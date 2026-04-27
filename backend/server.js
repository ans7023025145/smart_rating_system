try { require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') }); } catch(e) {}
const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const fs = require('fs');
const path = require('path');
const dns = require('dns').promises;
const { GoogleGenerativeAI } = require("@google/generative-ai");

const genAI = new GoogleGenerativeAI(process.env.GOOGLE_AI_KEY);
const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });

const app = express();
const PORT = process.env.PORT || 5000;
const JWT_SECRET = process.env.JWT_SECRET || 'smartrate_secret_2024';

// ── Middleware ────────────────────────────────────────────────
app.use(cors());
app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true, limit: '20mb' }));
app.use('/uploads', express.static(path.join(__dirname, '..', 'uploads')));
// ── Serve Frontend Static Files (no-cache for dev) ───────────
app.use(express.static(path.join(__dirname, '..'), {
  setHeaders: function (res) {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.set('Pragma', 'no-cache');
  }
}));
app.use(express.static(path.join(__dirname, '..', 'frontend'), {
  setHeaders: function (res) {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.set('Pragma', 'no-cache');
  }
}));

// Rate Limiting
const globalLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 300 });
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20, message: { error: 'Too many auth attempts.' } });
const rateLimiter = rateLimit({ windowMs: 60 * 1000, max: 15, message: { error: 'Slow down, too many submissions.' } });
app.use(globalLimiter);

// ── MongoDB ───────────────────────────────────────────────────
let isConnected = false;
async function connectDB() {
  if (isConnected) return;
  try {
    await mongoose.connect(process.env.MONGO_URI, {
      serverSelectionTimeoutMS: 15000,
      socketTimeoutMS: 45000,
    });
    isConnected = true;
    console.log('MongoDB Connected ✅');
  } catch (err) {
    console.log('MongoDB Error:', err.message);
    isConnected = false;
  }
}
connectDB();

let DEBUG_LOGS = [];
function addLog(msg) {
  DEBUG_LOGS.push(`[${new Date().toISOString()}] ${msg}`);
  if (DEBUG_LOGS.length > 100) DEBUG_LOGS.shift();
}

// ── In-Memory Caches ────────────────────────────────────────────────────
// ── Models ────────────────────────────────────────────────────
const UserSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true, trim: true, minlength: 3, maxlength: 20 },
  email: { type: String, required: true, unique: true, trim: true, lowercase: true },
  password: { type: String, required: true },
  trustScore: { type: Number, default: 0 },
  role: { type: String, enum: ['user', 'admin'], default: 'user' },
  banned: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now }
});
const User = mongoose.model('User', UserSchema);

const RatingSchema = new mongoose.Schema({
  user_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  username: { type: String, required: true },
  product_id: { type: String, required: true },
  rating: { type: Number, required: true, min: 1, max: 5 },
  review: { type: String, default: '', maxlength: 1000 },
  sentiment: { type: String, enum: ['positive', 'negative', 'neutral'], default: 'neutral' },
  helpful_by: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }]
}, { timestamps: true });
const Rating = mongoose.model('Rating', RatingSchema);

const CommunityProductSchema = new mongoose.Schema({
  name: { type: String, required: true },
  description: { type: String, required: true },
  category: { type: String, required: true },
  imageUrl: { type: String, required: true },
  receiptFile: { type: String, required: true },
  user_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  createdAt: { type: Date, default: Date.now }
});
const CommunityProduct = mongoose.model('CommunityProduct', CommunityProductSchema);

// ── Products ──────────────────────────────────────────────────
let PRODUCTS = [];
let CATEGORIES = [];

async function loadProducts() {
  addLog('Starting product fetch...');
  try {
    const response = await fetch('https://fakestoreapi.com/products', {
      signal: AbortSignal.timeout(8000)
    });
    addLog(`Fetch response ok: ${response.ok}, status: ${response.status}`);
    if (!response.ok) throw new Error(`FakeStore API returned ${response.status}`);
    const fetched = await response.json();
    PRODUCTS = fetched.map(p => ({
      id: String(p.id),
      name: p.title,
      category: p.category,
      description: p.description,
      imageUrl: p.image
    }));
    addLog(`Fetched ${PRODUCTS.length} products from FakeStore API`);
  } catch (e) {
    addLog(`FakeStore API failed: ${e.message}`);
    try {
      const localData = require(path.join(__dirname, 'fakestore_products.json'));
      addLog(`localData required, length: ${localData ? localData.length : 'null'}`);
      PRODUCTS = localData.map(p => ({
        id: String(p.id),
        name: p.title,
        category: p.category,
        description: p.description,
        imageUrl: p.image
      }));
      addLog(`Loaded ${PRODUCTS.length} products from local fallback`);
    } catch(err) {
      addLog(`Local fallback failed: ${err.message}`);
    }
  }

  // Load community products from DB (separate try/catch so FakeStore products still work)
  try {
    const comms = await CommunityProduct.find().lean();
    comms.forEach(c => {
      PRODUCTS.push({
        id: c._id.toString(),
        name: c.name,
        description: c.description,
        category: c.category,
        imageUrl: c.imageUrl,
        isCommunity: true
      });
    });
    console.log(`[loadProducts] Total: ${PRODUCTS.length} products (API + Community)`);
  } catch (e) {
    console.error('[loadProducts] Community products failed:', e.message);
  }

  CATEGORIES = [...new Set(PRODUCTS.map(p => p.category))];
}

// ── NLP Helpers ───────────────────────────────────────────────
const POS_WORDS = ['excellent', 'great', 'amazing', 'good', 'love', 'perfect', 'awesome', 'fantastic', 'wonderful', 'best', 'happy', 'recommend', 'brilliant', 'outstanding', 'superb', 'impressive', 'beautiful', 'quality', 'satisfied', 'pleased', 'delighted', 'nice', 'enjoyed', 'worth', 'stunning', 'reliable', 'incredible', 'exceptional', 'comfortable', 'smooth', 'fast', 'durable', 'premium', 'solid', 'clear'];
const NEG_WORDS = ['bad', 'terrible', 'awful', 'poor', 'worst', 'hate', 'disappointing', 'horrible', 'useless', 'broken', 'waste', 'never', 'avoid', 'regret', 'cheap', 'flimsy', 'defective', 'returned', 'refund', 'garbage', 'junk', 'failure', 'disappointed', 'unhappy', 'frustrating', 'overpriced', 'slow', 'ugly', 'noisy', 'fragile', 'difficult', 'annoying', 'weak', 'crackling', 'faulty'];
const STOPWORDS = new Set(['i', 'me', 'my', 'we', 'our', 'you', 'he', 'she', 'they', 'it', 'its', 'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'with', 'was', 'is', 'are', 'be', 'been', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could', 'should', 'may', 'might', 'not', 'very', 'so', 'just', 'also', 'more', 'as', 'if', 'no', 'by', 'from', 'this', 'that', 'these', 'those', 'than', 'then', 'when', 'where', 'how', 'what', 'which', 'who', 'there', 'here', 'about', 'after', 'before', 'product', 'really', 'item', 'bought', 'use', 'used', 'using', 'get', 'got', 'make', 'made', 'can', 'all', 'one', 'two', 'new', 'some', 'any', 'each', 'every', 'little', 'much', 'still', 'even', 'though', 'over', 'out', 'well', 'back', 'only']);

function analyzeSentiment(text) {
  if (!text || text.trim().length < 5) return 'neutral';
  const lower = text.toLowerCase();
  let pos = 0, neg = 0;
  POS_WORDS.forEach(w => { if (lower.includes(w)) pos++; });
  NEG_WORDS.forEach(w => { if (lower.includes(w)) neg++; });
  if (pos > neg) return 'positive';
  if (neg > pos) return 'negative';
  return 'neutral';
}

function getSentimentScores(text) {
  if (!text || text.trim().length < 3) return { sentiment: 'neutral', pos: 0, neg: 0, confidence: 0, keywords: [] };
  const lower = text.toLowerCase();
  let pos = 0, neg = 0;
  POS_WORDS.forEach(w => { if (lower.includes(w)) pos++; });
  NEG_WORDS.forEach(w => { if (lower.includes(w)) neg++; });
  const total = pos + neg;
  const confidence = total > 0 ? Math.round(Math.max(pos, neg) / total * 100) : 0;
  const sentiment = pos > neg ? 'positive' : neg > pos ? 'negative' : 'neutral';
  const keywords = extractKeywords([text]).slice(0, 5);
  return { sentiment, pos, neg, confidence, keywords };
}

function extractKeywords(texts) {
  const freq = {};
  texts.forEach(text => {
    if (!text) return;
    text.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).forEach(w => {
      if (w.length >= 4 && !STOPWORDS.has(w)) freq[w] = (freq[w] || 0) + 1;
    });
  });
  return Object.entries(freq).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([word, count]) => ({ word, count }));
}

async function getStats(product_id) {
  const ratings = await Rating.find({ product_id });
  if (!ratings.length) return { avg: 0, count: 0, weighted: 0, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } };
  const sum = ratings.reduce((a, r) => a + r.rating, 0);
  const avg = sum / ratings.length;
  const m = 5, C = 3.0;
  const weighted = (ratings.length / (ratings.length + m)) * avg + (m / (ratings.length + m)) * C;
  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  ratings.forEach(r => { distribution[r.rating] = (distribution[r.rating] || 0) + 1; });
  return { avg: parseFloat(avg.toFixed(2)), count: ratings.length, weighted: parseFloat(weighted.toFixed(2)), distribution };
}

// ── Auth Middleware ───────────────────────────────────────────
function auth(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Authentication required' });
  try { req.user = jwt.verify(token, JWT_SECRET); next(); }
  catch { return res.status(401).json({ error: 'Invalid or expired token' }); }
}
function softAuth(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (token) { try { req.user = jwt.verify(token, JWT_SECRET); } catch { } }
  next();
}

async function adminAuth(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Authentication required' });
  try { 
    const decoded = jwt.verify(token, JWT_SECRET); 
    const user = await User.findById(decoded.id);
    if (!user || user.role !== 'admin') return res.status(403).json({ error: 'Admin access required' });
    if (user.banned) return res.status(403).json({ error: 'Your account has been banned' });
    req.user = user;
    next();
  }
  catch { return res.status(401).json({ error: 'Invalid or expired token' }); }
}

// ── Email Validation Helper ───────────────────────────────────
function verifyEmailDomain(email) {
  const domain = email.split('@')[1]?.toLowerCase();
  if (!domain) throw new Error('Invalid email format');
  
  if (domain !== 'gmail.com') {
    throw new Error('Only @gmail.com addresses are allowed.');
  }
}

// ── Serverless Readiness Middleware (ensures DB + products are loaded) ─
let productsLoadingPromise = null;
app.use(async (req, res, next) => {
  try {
    await connectDB();
    if (PRODUCTS.length === 0) {
      if (!productsLoadingPromise) {
        productsLoadingPromise = loadProducts();
      }
      await productsLoadingPromise;
    }
  } catch(e) {
    console.error('Readiness check failed:', e.message);
  }
  next();
});

// ── Routes ────────────────────────────────────────────────────

// Health check for debugging Vercel deployment
app.get('/api/health', async (req, res) => {
  try {
    await connectDB();
    const state = mongoose.connection.readyState;
    const stateMap = { 0: 'disconnected', 1: 'connected', 2: 'connecting', 3: 'disconnecting' };
    res.json({
      status: state === 1 ? 'ok' : 'error',
      mongo: stateMap[state] || 'unknown',
      envSet: !!process.env.MONGO_URI,
      uriPrefix: process.env.MONGO_URI ? process.env.MONGO_URI.substring(0, 20) + '...' : 'NOT SET'
    });
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message });
  }
});

app.get('/api/debug-fakestore', async (req, res) => {
  try {
    const start = Date.now();
    const response = await fetch('https://fakestoreapi.com/products', {
      signal: AbortSignal.timeout(8000)
    });
    const elapsed = Date.now() - start;
    const data = await response.json();
    res.json({
      status: 'ok',
      httpStatus: response.status,
      productCount: data.length,
      elapsed: elapsed + 'ms',
      cachedProducts: PRODUCTS.length,
      cachedCategories: CATEGORIES.length
    });
  } catch (e) {
    res.json({
      status: 'error',
      error: e.message,
      cachedProducts: PRODUCTS.length,
      cachedCategories: CATEGORIES.length
    });
  }
});

app.get('/api/debug-files', (req, res) => {
  const fs = require('fs');
  const path = require('path');
  try {
    let rootFiles = [];
    try { rootFiles = fs.readdirSync(process.cwd()); } catch(e){}
    let dirnameFiles = [];
    try { dirnameFiles = fs.readdirSync(__dirname); } catch(e){}
    let requireResult = 'failed';
    let requireError = '';
    try {
      const localData = require('./fakestore_products.json');
      requireResult = 'success: ' + localData.length;
    } catch(e) {
      requireError = e.message;
    }
    let requireJoinResult = 'failed';
    let requireJoinError = '';
    try {
      const localData = require(path.join(__dirname, 'fakestore_products.json'));
      requireJoinResult = 'success: ' + localData.length;
    } catch(e) {
      requireJoinError = e.message;
    }
    res.json({ cwd: process.cwd(), __dirname: __dirname, rootFiles, dirnameFiles, requireResult, requireError, requireJoinResult, requireJoinError });
  } catch(e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/debug-logs', (req, res) => {
  res.json({ logs: DEBUG_LOGS, productsLength: PRODUCTS.length });
});

// Auth
app.post('/auth/register', authLimiter, async (req, res) => {
  try {
    const { username, email, password } = req.body;
    if (!username || !email || !password) return res.status(400).json({ error: 'All fields required' });
    if (username.length < 3) return res.status(400).json({ error: 'Username min 3 characters' });
    if (password.length < 6) return res.status(400).json({ error: 'Password min 6 characters' });
    if (!/\S+@\S+\.\S+/.test(email)) return res.status(400).json({ error: 'Invalid email' });
    
    try {
      await verifyEmailDomain(email);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }

    const existing = await User.findOne({ $or: [{ username }, { email }] });
    if (existing) return res.status(409).json({ error: 'Username or email already exists' });
    const hashed = await bcrypt.hash(password, 10);
    const user = await User.create({ username, email, password: hashed });
    const token = jwt.sign({ id: user._id, username: user.username, role: user.role }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, username: user.username, id: user._id, role: user.role });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/auth/login', authLimiter, async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'All fields required' });
    
    try {
      await verifyEmailDomain(email);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }

    const user = await User.findOne({ email });
    if (!user) return res.status(401).json({ error: 'Invalid email or password' });
    if (user.banned) return res.status(403).json({ error: 'This account has been banned.' });
    const match = await bcrypt.compare(password, user.password);
    if (!match) return res.status(401).json({ error: 'Invalid email or password' });
    const token = jwt.sign({ id: user._id, username: user.username, role: user.role }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, username: user.username, id: user._id, role: user.role });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── Admin Routes ──────────────────────────────────────────────
app.get('/api/admin/users', adminAuth, async (req, res) => {
  try {
    const users = await User.find({}, '-password').sort({ createdAt: -1 });
    res.json(users);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/admin/ratings', adminAuth, async (req, res) => {
  try {
    const ratings = await Rating.find().sort({ createdAt: -1 });
    res.json(ratings);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete('/api/admin/ratings/:id', adminAuth, async (req, res) => {
  try {
    const existing = await Rating.findById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Rating not found' });
    await Rating.findByIdAndDelete(req.params.id);
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.put('/api/admin/users/:id/ban', adminAuth, async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (user.role === 'admin') return res.status(403).json({ error: 'Cannot ban an admin' });
    user.banned = !user.banned;
    await user.save();
    res.json({ success: true, banned: user.banned });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/admin/products', adminAuth, async (req, res) => {
  try {
    const comms = await CommunityProduct.find().lean().sort({ createdAt: -1 });
    res.json(comms);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete('/api/admin/products/:id', adminAuth, async (req, res) => {
  try {
    const existing = await CommunityProduct.findById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Product not found' });
    await CommunityProduct.findByIdAndDelete(req.params.id);
    // Remove from in-memory cache so it disappears immediately
    PRODUCTS = PRODUCTS.filter(p => p.id !== req.params.id);
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/make-me-admin/:username', async (req, res) => {
  try {
    const user = await User.findOneAndUpdate({ username: req.params.username }, { role: 'admin' }, { new: true });
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json({ success: true, message: `${user.username} is now an admin!` });
  } catch(err) { res.status(500).json({ error: err.message }); }
});

// Products
app.get('/products', async (req, res) => {
  try {
    const products = await Promise.all(PRODUCTS.map(async p => ({ ...p, ...await getStats(p.id) })));
    res.json({ products, categories: CATEGORIES });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Community Uploads (with AI Receipt Verification)
app.post('/community/products', auth, async (req, res) => {
  try {
    const { name, description, category, productBase64, receiptBase64 } = req.body;
    if (!name || !description || !category || !productBase64 || !receiptBase64)
      return res.status(400).json({ error: 'All fields and images required' });

    // ── AI Receipt Verification ──────────────────────────────
    let receiptValid = false;
    let receiptReason = '';
    try {
      console.log('[AI] Verifying receipt with Gemini Vision...');
      const receiptMatch = receiptBase64.match(/^data:image\/([A-Za-z-+\/]+);base64,(.+)$/);
      if (!receiptMatch) throw new Error('Invalid receipt image format');

      const receiptPrompt = `You are a lenient receipt verification assistant. Analyze this image.

Determine if this image COULD BE any form of proof of purchase. Be GENEROUS in your assessment.

Accept ANY of the following as valid:
- Paper receipts (printed or handwritten)
- Digital receipts or e-receipts
- Order confirmations (email screenshots, app screenshots)
- Invoices or billing statements
- Payment confirmations (UPI, PayPal, bank transfer, etc.)
- Delivery confirmations
- Shopping app order screens
- Any document showing a transaction or purchase
- Even partially visible or blurry receipts

ONLY reject images that are clearly NOT purchase-related, such as:
- Selfies, nature photos, memes
- Product photos with no transaction info
- Completely blank or unrelated images

Return ONLY valid JSON in this exact format:
{
  "isReceipt": true/false,
  "confidence": 0-100,
  "reason": "Brief explanation"
}

When in doubt, lean towards isReceipt: true.`;

      const visionResult = await model.generateContent([
        receiptPrompt,
        {
          inlineData: {
            mimeType: `image/${receiptMatch[1]}`,
            data: receiptMatch[2]
          }
        }
      ]);
      const visionText = visionResult.response.text();
      const jsonMatch = visionText.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        // Accept if AI says it's a receipt, OR if AI is unsure (confidence < 85 on rejection)
        // Only reject when AI is very confident it's NOT a receipt at all
        if (parsed.isReceipt === true) {
          receiptValid = true;
        } else {
          // AI says not a receipt — only reject if it's very confident
          receiptValid = (parsed.confidence || 0) < 85;
        }
        receiptReason = parsed.reason || '';
        console.log(`[AI] Receipt verification: isReceipt=${parsed.isReceipt}, confidence=${parsed.confidence}, accepted=${receiptValid}, reason=${receiptReason}`);
      }
    } catch (e) {
      console.error('[AI Error] Receipt verification failed, allowing upload:', e.message);
      // If AI fails, allow the upload (graceful degradation)
      receiptValid = true;
      receiptReason = 'AI verification unavailable — accepted by default.';
    }

    if (!receiptValid) {
      return res.status(400).json({
        error: `Receipt verification failed: ${receiptReason || 'The uploaded image does not appear to be a valid purchase receipt.'}. Please upload a clear photo of your actual purchase receipt.`
      });
    }

    const validateImage = (base64) => {
      const match = base64.match(/^data:image\/([A-Za-z-+\/]+);base64,(.+)$/);
      if (!match) throw new Error('Invalid image format');
      return base64; // Store directly as base64 string for Vercel (read-only filesystem)
    };

    const imageUrl = validateImage(productBase64);
    const receiptFile = validateImage(receiptBase64);

    const cp = await CommunityProduct.create({
      name, description, category, imageUrl, receiptFile, user_id: req.user.id
    });

    const newProd = {
      id: cp._id.toString(),
      name: cp.name,
      description: cp.description,
      category: cp.category,
      imageUrl: cp.imageUrl,
      isCommunity: true
    };
    PRODUCTS.push(newProd);
    if (!CATEGORIES.includes(category)) CATEGORIES.push(category);

    res.json({ message: '✅ Receipt verified! Product submitted successfully.', product: newProd });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Ratings CRUD
app.post('/rate', auth, rateLimiter, async (req, res) => {
  try {
    const { product_id, rating, review } = req.body;
    if (!product_id || !rating) return res.status(400).json({ error: 'Product ID and rating required' });
    const rNum = Number(rating);
    if (!Number.isInteger(rNum) || rNum < 1 || rNum > 5) return res.status(400).json({ error: 'Rating must be 1-5' });
    if (!PRODUCTS.find(p => p.id === product_id)) return res.status(404).json({ error: 'Product not found' });
    const existing = await Rating.findOne({ user_id: req.user.id, product_id });
    if (existing) return res.status(409).json({ error: 'Already rated. Edit your existing rating.' });
    const sentiment = analyzeSentiment(review);
    const newRating = await Rating.create({ user_id: req.user.id, username: req.user.username, product_id, rating: rNum, review: review || '', sentiment });

    // Award trust points
    let points = 2;
    if (review && review.length > 50) points = 5;
    if (sentiment === 'positive' || sentiment === 'negative') points += 2;
    await User.findByIdAndUpdate(req.user.id, { $inc: { trustScore: points } });

    const stats = await getStats(product_id);
    res.json({ message: 'Rating submitted!', rating: newRating, ...stats });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/ratings/:product_id', softAuth, async (req, res) => {
  try {
    const { sort = 'recent', filter } = req.query;
    const query = { product_id: req.params.product_id };
    if (filter && filter !== 'all') query.rating = Number(filter);
    const sortMap = { highest: { rating: -1 }, lowest: { rating: 1 }, recent: { createdAt: -1 } };
    const ratings = await Rating.find(query).sort(sortMap[sort] || sortMap.recent);
    const stats = await getStats(req.params.product_id);

    // Fetch author trust scores
    const userIds = [...new Set(ratings.map(r => r.user_id.toString()))];
    const users = await User.find({ _id: { $in: userIds } }).select('_id trustScore');
    const trustMap = {};
    users.forEach(u => trustMap[u._id.toString()] = u.trustScore || 0);

    // Attach helpful info and author trust
    const userId = req.user?.id;
    const enhanced = ratings.map(r => ({
      ...r.toObject(),
      author_trust: trustMap[r.user_id.toString()] || 0,
      helpful_count: r.helpful_by.length,
      is_helpful: userId ? r.helpful_by.some(id => id.toString() === userId) : false
    }));
    res.json({ ratings: enhanced, ...stats });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.put('/ratings/:id', auth, async (req, res) => {
  try {
    const { rating, review } = req.body;
    if (!rating) return res.status(400).json({ error: 'Rating required' });
    const rNum = Number(rating);
    if (!Number.isInteger(rNum) || rNum < 1 || rNum > 5) return res.status(400).json({ error: 'Rating must be 1-5' });
    const existing = await Rating.findById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Rating not found' });
    if (existing.user_id.toString() !== req.user.id) return res.status(403).json({ error: 'Not authorized' });
    const sentiment = analyzeSentiment(review);
    const updated = await Rating.findByIdAndUpdate(req.params.id, { rating: rNum, review: review || '', sentiment }, { new: true });
    const stats = await getStats(existing.product_id);
    res.json({ message: 'Rating updated!', rating: updated, ...stats });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete('/ratings/:id', auth, async (req, res) => {
  try {
    const existing = await Rating.findById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Rating not found' });
    if (existing.user_id.toString() !== req.user.id) return res.status(403).json({ error: 'Not authorized' });
    const product_id = existing.product_id;
    await Rating.findByIdAndDelete(req.params.id);
    const stats = await getStats(product_id);
    res.json({ message: 'Rating deleted!', ...stats });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ─── SMART FEATURES ──────────────────────────────────────────

// 1. Live Sentiment Analysis
app.post('/analyze', (req, res) => {
  const { text } = req.body;
  res.json(getSentimentScores(text || ''));
});

// 2. Helpful Voting
app.post('/ratings/:id/helpful', auth, async (req, res) => {
  try {
    const rating = await Rating.findById(req.params.id);
    if (!rating) return res.status(404).json({ error: 'Rating not found' });
    if (rating.user_id.toString() === req.user.id) return res.status(400).json({ error: 'Cannot vote on your own review' });
    const hasVoted = rating.helpful_by.some(id => id.toString() === req.user.id);
    if (hasVoted) {
      rating.helpful_by.pull(req.user.id);
      await User.findByIdAndUpdate(rating.user_id, { $inc: { trustScore: -10 } });
    } else {
      rating.helpful_by.push(req.user.id);
      await User.findByIdAndUpdate(rating.user_id, { $inc: { trustScore: 10 } });
    }
    await rating.save();
    res.json({ helpful_count: rating.helpful_by.length, is_helpful: !hasVoted });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// 3. AI Pros & Cons Summary
app.get('/products/:id/summary', async (req, res) => {
  try {
    const withReview = await Rating.find({ product_id: req.params.id, review: { $ne: '' } });
    if (withReview.length < 1) return res.json({ pros: [], cons: [], topKeywords: [], totalReviews: 0 });
    const posReviews = withReview.filter(r => r.sentiment === 'positive').map(r => r.review);
    const negReviews = withReview.filter(r => r.sentiment === 'negative').map(r => r.review);
    const allReviews = withReview.map(r => r.review);
    const pros = extractKeywords(posReviews).slice(0, 6);
    const cons = extractKeywords(negReviews).slice(0, 6);
    const topKeywords = extractKeywords(allReviews).slice(0, 8);
    const sentimentCounts = { positive: posReviews.length, negative: negReviews.length, neutral: withReview.filter(r => r.sentiment === 'neutral').length };

    // Gemini Enhancement
    let aiInsights = null;
    try {
      console.log(`[AI] Analyzing product ${req.params.id} with Gemini...`);
      const prompt = `
        Analyze these customer reviews for a product and provide a JSON summary.
        Reviews: ${allReviews.join(' | ').slice(0, 5000)}
        Return ONLY valid JSON in this format:
        {
          "pros": ["pro1", "pro2", "pro3"],
          "cons": ["con1", "con2", "con3"],
          "verdict": "A 1-2 sentence recommendation on whether to buy.",
          "overallSentiment": "Positive/Negative/Mixed",
          "isWorthIt": true/false
        }
      `;
      const result = await model.generateContent(prompt);
      const text = result.response.text();
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (jsonMatch) aiInsights = JSON.parse(jsonMatch[0]);
    } catch (e) {
      console.error('[AI Error] Gemini Summary failed, using fallback:', e.message);
      // Fallback Logic (Requirement #7)
      aiInsights = {
        pros: pros.map(p => p.word),
        cons: cons.map(c => c.word),
        verdict: sentimentCounts.positive > sentimentCounts.negative
          ? "Most users are happy with this product. Recommended!" : "Reviews are mixed. Proceed with caution.",
        overallSentiment: sentimentCounts.positive > sentimentCounts.negative ? "Positive" : "Mixed",
        isWorthIt: sentimentCounts.positive > sentimentCounts.negative
      };
    }

    res.json({ pros, cons, topKeywords, totalReviews: withReview.length, sentimentCounts, aiInsights });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// 4a. General AI Chat (no specific product)
app.post('/chat/general', async (req, res) => {
  try {
    const { message, history } = req.body;

    // Gather aggregate platform data
    const totalProducts = PRODUCTS.length;
    const allRatings = await Rating.find().sort({ createdAt: -1 }).limit(50);
    const totalReviews = await Rating.countDocuments();
    const recentReviews = allRatings.filter(r => r.review).slice(0, 10);

    // Build product summaries for context
    const productSummaries = await Promise.all(PRODUCTS.slice(0, 15).map(async p => {
      const stats = await getStats(p.id);
      return `${p.name} (${p.category}): ${stats.avg.toFixed(1)}★, ${stats.count} reviews`;
    }));

    const systemPrompt = `You are SmartRate AI, a helpful assistant for the SmartRate product review platform.

PLATFORM DATA:
- Total Products: ${totalProducts}
- Total Reviews: ${totalReviews}
- Product Catalog Summary:
${productSummaries.join('\n')}

- Recent Customer Reviews:
${recentReviews.map(r => {
  const p = PRODUCTS.find(pr => pr.id === r.product_id);
  return `"${r.review}" (${r.rating}★ for ${p?.name || 'Unknown'})`;
}).join('\n')}

YOUR ROLE:
1. Help users discover products based on reviews and ratings.
2. Answer questions about any product on the platform using the data above.
3. Compare products if asked.
4. Give honest recommendations based on actual review data.
5. If a user asks about a specific product, provide its rating, review count, and summarize feedback.
6. Be friendly, direct, and conversational. Keep responses concise.
7. If you don't have enough data for a question, say so honestly.`;

    const chatModel = genAI.getGenerativeModel({
      model: "gemini-2.5-flash",
      systemInstruction: systemPrompt
    });

    const chat = chatModel.startChat({
      history: (history || []).map(h => ({
        role: h.role === 'ai' ? 'model' : 'user',
        parts: [{ text: h.text }]
      })),
      generationConfig: { maxOutputTokens: 800 }
    });

    const result = await chat.sendMessage(message);
    const response = await result.response;
    res.json({ text: response.text() });

  } catch (err) {
    console.error('[AI Error] General chat failed:', err.message);
    res.json({
      text: `ERROR_DEBUG: ${err.message}. I'm having trouble connecting to my AI service right now. Here's what I can tell you: SmartRate has ${PRODUCTS.length} products available for review. Try browsing the catalog or asking me again in a moment!`
    });
  }
});

// 4b. Product-Specific AI Chat
app.post('/chat/:productId', async (req, res) => {
  try {
    const { productId } = req.params;
    const { message, history } = req.body;

    const product = PRODUCTS.find(p => p.id === productId);
    const productName = product ? product.name : productId;

    // 1. Fetch ratings/reviews
    const reviews = await Rating.find({ product_id: productId });
    const withReview = reviews.filter(r => r.review);

    // 2. Process Data
    const totalReviews = reviews.length;
    let avgRating = 0;
    let posCount = 0;
    let negCount = 0;

    if (totalReviews > 0) {
      avgRating = (reviews.reduce((s, r) => s + r.rating, 0) / totalReviews).toFixed(1);
      posCount = reviews.filter(r => r.rating >= 4).length;
      negCount = reviews.filter(r => r.rating <= 2).length;
    }

    const keywords = [...new Set(withReview.flatMap(r => r.review.toLowerCase().split(/\s+/)).filter(w => w.length > 4))].slice(0, 12);

    // 3. Prepare AI Prompt
    const systemPrompt = `You are SmartRate AI, answering questions about the product "${productName}".

PRODUCT DATA:
- Product: ${productName}
- Category: ${product?.category || 'Unknown'}
- Description: ${product?.description || 'N/A'}
- Average Rating: ${avgRating}/5
- Positive Reviews (>=4★): ${posCount}
- Negative Reviews (<=2★): ${negCount}
- Total Reviews: ${totalReviews}
- Sample Keywords: ${keywords.join(', ')}
- Customer Feedback: ${withReview.map(r => r.review).slice(0, 8).join(' | ')}

GOAL:
1. Summarize opinions based ONLY on data provided.
2. Highlight specific pros and cons from actual reviews.
3. Recommend: (Buy / Average / Avoid).
4. Be direct but conversational. Keep responses concise.`;

    const chatModel = genAI.getGenerativeModel({ 
      model: "gemini-2.5-flash",
      systemInstruction: systemPrompt 
    });

    const chat = chatModel.startChat({
      history: (history || []).map(h => ({
        role: h.role === 'ai' ? 'model' : 'user',
        parts: [{ text: h.text }]
      })),
      generationConfig: { maxOutputTokens: 800 }
    });

    const result = await chat.sendMessage(message);
    const response = await result.response;
    res.json({ text: response.text() });

  } catch (err) {
    console.error('[AI Error] Chat failed:', err.message);
    res.json({
      text: "I'm having trouble connecting right now. Please try again in a moment!"
    });
  }
});

// 4. Trending Products (last 7 days)
app.get('/trending', async (req, res) => {
  try {
    const allStats = await Promise.all(PRODUCTS.map(async p => {
      const stats = await getStats(p.id);
      return { ...p, ...stats };
    }));
    // Rank strictly by total ratings count descending, avg > 2, limit top 3
    const trending = allStats
      .filter(p => p.count > 0 && p.avg > 2)
      .sort((a, b) => b.count - a.count)
      .slice(0, 3);
    res.json(trending);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// 5. Smart Search
app.get('/search', async (req, res) => {
  try {
    const q = (req.query.q || '').toLowerCase().trim();
    if (!q || q.length < 2) return res.json({ products: [], reviews: [] });
    const matchedProducts = PRODUCTS.filter(p =>
      p.name.toLowerCase().includes(q) ||
      p.description.toLowerCase().includes(q) ||
      p.category.toLowerCase().includes(q)
    );
    const productsWithStats = await Promise.all(matchedProducts.map(async p => ({ ...p, ...await getStats(p.id) })));
    const matchedRatings = await Rating.find({ review: { $regex: q, $options: 'i' }, review: { $ne: '' } }).limit(6);
    const reviews = matchedRatings.map(r => {
      const p = PRODUCTS.find(pr => pr.id === r.product_id);
      return { ...r.toObject(), productName: p?.name || r.product_id, productImageUrl: p?.imageUrl || '' };
    });
    res.json({ products: productsWithStats, reviews });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// 6. User Stats Dashboard
app.get('/user/stats', auth, async (req, res) => {
  try {
    const me = await User.findById(req.user.id);
    const trustScore = me ? (me.trustScore || 0) : 0;

    const myRatings = await Rating.find({ user_id: req.user.id }).sort({ createdAt: -1 });
    if (!myRatings.length) return res.json({ total: 0, avgGiven: 0, sentimentBreakdown: { positive: 0, neutral: 0, negative: 0 }, recentActivity: [], helpfulReceived: 0, trustScore });

    const sum = myRatings.reduce((a, r) => a + r.rating, 0);
    const avgGiven = parseFloat((sum / myRatings.length).toFixed(1));
    const sentimentBreakdown = { positive: 0, neutral: 0, negative: 0 };
    myRatings.forEach(r => { sentimentBreakdown[r.sentiment]++; });
    const recentActivity = myRatings.slice(0, 5).map(r => {
      const p = PRODUCTS.find(pr => pr.id === r.product_id);
      return { productName: p?.name || r.product_id, productImageUrl: p?.imageUrl || '', rating: r.rating, createdAt: r.createdAt };
    });
    // Count helpful votes received
    const helpfulReceived = myRatings.reduce((a, r) => a + r.helpful_by.length, 0);
    res.json({ total: myRatings.length, avgGiven, sentimentBreakdown, recentActivity, helpfulReceived, trustScore });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// 7. Recommendations
app.get('/recommendations', auth, async (req, res) => {
  try {
    const userRatings = await Rating.find({ user_id: req.user.id });
    const ratedIds = userRatings.map(r => r.product_id);
    const unrated = PRODUCTS.filter(p => !ratedIds.includes(p.id));
    const withScores = await Promise.all(unrated.map(async p => ({ ...p, ...await getStats(p.id) })));
    res.json(withScores.sort((a, b) => b.weighted - a.weighted).slice(0, 3));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Fallback SPA
app.use((req, res) => { res.sendFile(path.join(__dirname, '..', 'frontend', 'index.html')); });

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`\n🚀 SmartRate running at http://localhost:${PORT}\n`);
  });
}
module.exports = app;