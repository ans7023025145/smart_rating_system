/* ============================================================
   SmartRate v3 — Frontend Logic with Smart Features
   ============================================================ */

const API = window.location.hostname === 'localhost' ? 'http://localhost:5000' : '';

// ── State ────────────────────────────────────────────────────
var currentUser    = null;
var allProducts    = [];
var currentProduct = null;
var currentRating  = 0;
var currentSort    = 'recent';
var currentFilter  = 'all';
var userRatingData = null;
var sentimentTimer = null;
var lastSentiment  = 'neutral';
var searchTimer    = null;
var chatHistory    = [];
var isChatOpen     = false;

// ── Init ─────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', function() {
  var token    = localStorage.getItem('srs_token');
  var username = localStorage.getItem('srs_username');
  var userId   = localStorage.getItem('srs_userId');
  var role     = localStorage.getItem('srs_role');
  if (token && username && userId) {
    currentUser = { token: token, username: username, id: userId, role: role };
    showProducts();
  } else {
    showSection('authSection');
  }
  // Close search on outside click
  document.addEventListener('click', function(e) {
    if (!e.target.closest('#searchWrap')) hideSearchResults();
  });
});

// ============================================================
// UTILITIES
// ============================================================
function showLoading(msg) {
  document.getElementById('loadingText').textContent = msg || 'Loading…';
  document.getElementById('loadingOverlay').classList.remove('hidden');
}
function hideLoading() {
  document.getElementById('loadingOverlay').classList.add('hidden');
}

function showToast(msg, type) {
  type = type || 'success';
  var icons = { success:'✅', error:'❌', info:'ℹ️', warning:'⚠️' };
  var ct = document.getElementById('toastContainer');
  var t  = document.createElement('div');
  t.className = 'toast toast-' + type;
  t.innerHTML = '<span style="font-size:16px">' + (icons[type]||'ℹ️') + '</span><span>' + escHtml(msg) + '</span>';
  ct.appendChild(t);
  setTimeout(function() { t.classList.add('show'); }, 10);
  setTimeout(function() { t.classList.remove('show'); setTimeout(function(){ t.remove(); }, 400); }, 3500);
}

function showSection(id) {
  ['authSection','productsSection','detailSection','uploadSection'].forEach(function(s) {
    document.getElementById(s).classList.add('hidden');
  });
  document.getElementById(id).classList.remove('hidden');
}

function starsHTML(avg, size) {
  size = size || 'md';
  var sizeClass = size === 'lg' ? 'star-lg' : size === 'sm' ? 'star-sm' : 'star-md';
  var html = '';
  for (var i = 1; i <= 5; i++) {
    var diff = i - avg;
    var cls  = diff <= 0 ? 'star-filled' : diff < 1 ? 'star-half' : 'star-empty';
    html += '<span class="star-d ' + sizeClass + ' ' + cls + '">★</span>';
  }
  return html;
}

function sentimentBadge(s) {
  var map = {
    positive: { icon:'😊', label:'Positive', cls:'s-positive' },
    negative: { icon:'😞', label:'Negative', cls:'s-negative' },
    neutral:  { icon:'😐', label:'Neutral',  cls:'s-neutral'  }
  };
  var d = map[s] || map.neutral;
  return '<span class="s-badge ' + d.cls + '">' + d.icon + ' ' + d.label + '</span>';
}

function timeAgo(dateStr) {
  var diff = Math.floor((Date.now() - new Date(dateStr)) / 1000);
  if (diff < 60)      return 'just now';
  if (diff < 3600)    return Math.floor(diff/60)   + 'm ago';
  if (diff < 86400)   return Math.floor(diff/3600)  + 'h ago';
  if (diff < 2592000) return Math.floor(diff/86400) + 'd ago';
  return new Date(dateStr).toLocaleDateString();
}

function escHtml(str) {
  return String(str)
    .replace(/&/g,'&amp;').replace(/</g,'&lt;')
    .replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function getTrustBadge(score) {
  if (score >= 100) return { label: 'Expert Reviewer', icon: '👑', class: 'trust-expert' };
  if (score >= 20)  return { label: 'Trusted Profile', icon: '🛡️', class: 'trust-trusted' };
  return { label: 'Novice', icon: '🌱', class: 'trust-novice' };
}

function truncate(str, n) {
  return str && str.length > n ? str.slice(0, n) + '…' : (str || '');
}

async function api(endpoint, method, body) {
  method = method || 'GET';
  var headers = { 'Content-Type': 'application/json' };
  if (currentUser && currentUser.token) headers['Authorization'] = 'Bearer ' + currentUser.token;
  var opts = { method: method, headers: headers };
  if (body) opts.body = JSON.stringify(body);
  var res  = await fetch(API + endpoint, opts);
  var data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}

// ============================================================
// AUTH
// ============================================================
function switchTab(tab) {
  document.getElementById('loginForm').classList.toggle('hidden',    tab !== 'login');
  document.getElementById('registerForm').classList.toggle('hidden', tab !== 'register');
  document.getElementById('loginTab').classList.toggle('active', tab === 'login');
  document.getElementById('regTab').classList.toggle('active',   tab === 'register');
}

async function handleLogin(e) {
  e.preventDefault();
  var email    = document.getElementById('loginEmail').value.trim();
  var password = document.getElementById('loginPassword').value;
  try {
    showLoading('Signing in…');
    var data = await api('/auth/login', 'POST', { email:email, password:password });
    saveUser(data);
    showToast('Welcome back, ' + data.username + '! 👋');
    showProducts();
  } catch(err) {
    showToast(err.message, 'error');
  } finally { hideLoading(); }
}

async function handleRegister(e) {
  e.preventDefault();
  var username = document.getElementById('regUsername').value.trim();
  var email    = document.getElementById('regEmail').value.trim();
  var password = document.getElementById('regPassword').value;
  try {
    showLoading('Creating account…');
    var data = await api('/auth/register', 'POST', { username:username, email:email, password:password });
    saveUser(data);
    showToast('Welcome to SmartRate, ' + data.username + '! 🎉');
    showProducts();
  } catch(err) {
    showToast(err.message, 'error');
  } finally { hideLoading(); }
}

function saveUser(data) {
  currentUser = { token:data.token, username:data.username, id:data.id, role:data.role };
  localStorage.setItem('srs_token',    data.token);
  localStorage.setItem('srs_username', data.username);
  localStorage.setItem('srs_userId',   data.id);
  if (data.role) localStorage.setItem('srs_role', data.role);
}

function logout() {
  currentUser = null;
  ['srs_token','srs_username','srs_userId','srs_role'].forEach(function(k){ localStorage.removeItem(k); });
  document.getElementById('headerUser').classList.add('hidden');
  document.getElementById('adminBtn')?.classList.add('hidden');
  showToast('Logged out. See you soon!', 'info');
  showSection('authSection');
}

// ============================================================
// PRODUCTS
// ============================================================
async function showProducts() {
  showSection('productsSection');
  var hu = document.getElementById('headerUser');
  if (hu) {
    hu.classList.remove('hidden');
    document.getElementById('welcomeUser').textContent = truncate(currentUser.username, 12);
    document.getElementById('userAvatar').textContent = currentUser.username.charAt(0).toUpperCase();
    if (currentUser.role === 'admin' && document.getElementById('adminBtn')) {
      document.getElementById('adminBtn').classList.remove('hidden');
    }
  }// Reset chips
  document.querySelectorAll('#catsBar .chip').forEach(function(c){ c.classList.remove('active'); });
  var first = document.querySelector('#catsBar .chip');
  if (first) first.classList.add('active');

  showLoading('Loading products…');
  try {
    var data = await api('/products');
    allProducts = data.products || [];
    renderCategories(data.categories || []);
    renderProducts(allProducts);
    loadTrending();
    loadRecs();
  } catch(err) {
    showToast('Failed to load products: ' + err.message, 'error');
  } finally { hideLoading(); }
}

function renderProducts(products) {
  var grid = document.getElementById('productsGrid');
  if (!products.length) {
    grid.innerHTML = '<p class="no-results">No products in this category.</p>';
    return;
  }
  var maxCount = Math.max.apply(null, products.map(function(p){ return p.count||0; }).concat([0]));
  grid.innerHTML = products.map(function(p) {
    var isTop = (p.weighted||0) >= 4.0 && (p.count||0) >= 2;
    var isPop = p.count === maxCount && maxCount > 0;
    var badges = (p.isCommunity ? '<span class="prod-badge" style="background:rgba(52,211,153,0.15);color:#34d399;border:1px solid rgba(52,211,153,0.3);box-shadow:0 0 10px rgba(52,211,153,0.1)">✅ Verified Upload</span>' : '') +
                 (isTop ? '<span class="prod-badge badge-top">🏆 Top Rated</span>' : '') +
                 (isPop ? '<span class="prod-badge badge-pop">🔥 Popular</span>' : '');
    var avgTxt = (p.avg && p.avg > 0) ? p.avg.toFixed(1) : '—';
    var descRaw = p.description || '';
    var cleanFullDesc = escHtml(descRaw).replace(/'/g, '&#39;').replace(/"/g, '&quot;');
    var shortDesc = descRaw.length > 75 ? escHtml(descRaw.substring(0, 75)) + '... <span style="color:var(--primary);font-weight:700;cursor:pointer;" onclick="event.stopPropagation(); this.parentElement.innerHTML=\'' + cleanFullDesc + '\';">See more</span>' : escHtml(descRaw);
    return '<div class="product-card" onclick="openProduct(\'' + p.id + '\')">' +
      '<div class="prod-img-wrap"><img src="' + p.imageUrl + '" class="prod-img" alt="product"></div>' +
      '<div class="prod-badges">' + badges + '</div>' +
      '<div class="prod-name">' + escHtml(p.name) + '</div>' +
      '<span class="prod-cat">' + escHtml(p.category) + '</span>' +
      '<p class="prod-desc">' + shortDesc + '</p>' +
      '<div class="prod-rating">' +
        '<div class="stars-row">' + starsHTML(p.avg||0) + '</div>' +
        '<span class="prod-avg">' + avgTxt + '</span>' +
      '</div>' +
      '<div class="prod-count">' + (p.count||0) + ' review' + ((p.count||0)!==1?'s':'') + '</div>' +
      '<div class="prod-hint">View &amp; Rate</div>' +
    '</div>';
  }).join('');
}

function renderCategories(cats) {
  var html = '<button class="chip active" onclick="filterCat(\'all\', this)">All</button>';
  cats.forEach(function(c) {
    if (c) html += '<button class="chip" style="text-transform: capitalize;" onclick="filterCat(\'' + c + '\', this)">' + escHtml(c) + '</button>';
  });
  document.getElementById('catsBar').innerHTML = html;
}

function filterCat(cat, btn) {
  document.querySelectorAll('#catsBar .chip').forEach(function(c){ c.classList.remove('active'); });
  btn.classList.add('active');
  renderProducts(cat === 'all' ? allProducts : allProducts.filter(function(p){ return p.category===cat; }));
}

// ── Recommendations ──────────────────────────────────────────
async function loadRecs() {
  try {
    var recs = await api('/recommendations');
    if (recs.length > 0) {
      document.getElementById('recBtn').classList.remove('hidden');
      document.getElementById('recBadge').textContent = recs.length;
      document.getElementById('recList').innerHTML = recs.map(function(p) {
        return '<div class="rec-item" onclick="openProduct(\'' + p.id + '\')">' +
          '<div class="rec-img-wrap"><img src="' + p.imageUrl + '" class="rec-img" alt=""></div>' +
          '<div><div class="rec-name">' + escHtml(p.name) + '</div>' +
          '<div class="rec-stars">' + starsHTML(p.weighted||0,'sm') + ' (' + ((p.weighted||0).toFixed(1)) + ')</div></div>' +
        '</div>';
      }).join('');
    }
  } catch(e) { /* optional */ }
}

function toggleRec() { document.getElementById('recPanel').classList.toggle('hidden'); }

// ── 🔥 TRENDING ──────────────────────────────────────────────
async function loadTrending() {
  try {
    var trending = await api('/trending');
    if (!trending.length) return;
    var sec  = document.getElementById('trendingSection');
    var list = document.getElementById('trendingList');
    var htmlStr = trending.map(function(p, i) {
      var avg = (p.avg||0) > 0 ? p.avg.toFixed(1) : 'New';
      return '<div class="trending-card" onclick="openProduct(\'' + p.id + '\')">' +
        '<span class="trending-rank">#' + (i+1) + '</span>' +
        '<div class="trending-img-wrap"><img src="' + p.imageUrl + '" class="trending-img" alt=""></div>' +
        '<div class="trending-name">' + escHtml(p.name) + '</div>' +
        '<div class="trending-meta">' +
          '<span class="trending-activity">👥 ' + (p.count||0) + ' raters</span>' +
          '<span class="trending-avg">· ' + avg + '★</span>' +
        '</div>' +
      '</div>';
    }).join('');
    list.innerHTML = htmlStr;
    sec.classList.remove('hidden');
  } catch(e) { /* optional */ }
}

// ── 🔍 SMART SEARCH ──────────────────────────────────────────
function showSearch() {
  var val = document.getElementById('searchInput').value.trim();
  if (val.length >= 2) {
    document.getElementById('searchResults').classList.remove('hidden');
  }
}

function hideSearchResults() {
  var el = document.getElementById('searchResults');
  if (el) el.classList.add('hidden');
}

function doSearch(val) {
  clearTimeout(searchTimer);
  var q = val.trim();
  if (q.length < 2) { hideSearchResults(); return; }
  searchTimer = setTimeout(async function() {
    try {
      var data = await api('/search?q=' + encodeURIComponent(q));
      renderSearchResults(data, q);
    } catch(e) { /* ignore */ }
  }, 280);
}

function renderSearchResults(data, q) {
  var box = document.getElementById('searchResults');
  box.classList.remove('hidden');
  var html = '';
  if (data.products.length === 0 && data.reviews.length === 0) {
    html = '<div class="search-empty">No results for "' + escHtml(q) + '"</div>';
  } else {
    if (data.products.length) {
      html += '<div class="search-section-label">Products</div>';
      html += data.products.map(function(p) {
        var avg = (p.avg||0) > 0 ? p.avg.toFixed(1) + '★' : 'No ratings';
        return '<div class="search-item" onclick="openProduct(\'' + p.id + '\');hideSearchResults()">' +
          '<div class="search-item-img-wrap"><img src="' + p.imageUrl + '" class="search-item-img" alt=""></div>' +
          '<div><div class="search-item-name">' + escHtml(p.name) + '</div>' +
          '<div class="search-item-meta">' + escHtml(p.category) + ' · ' + avg + '</div></div>' +
        '</div>';
      }).join('');
    }
    if (data.reviews.length) {
      if (data.products.length) html += '<hr class="search-divider">';
      html += '<div class="search-section-label">Reviews mentioning "' + escHtml(q) + '"</div>';
      html += data.reviews.map(function(r) {
        return '<div class="search-item" onclick="openProduct(\'' + r.product_id + '\');hideSearchResults()">' +
          '<div class="search-item-img-wrap"><img src="' + r.productImageUrl + '" class="search-item-img" alt=""></div>' +
          '<div><div class="search-item-name">' + escHtml(r.productName) + '</div>' +
          '<div class="search-item-excerpt">' + escHtml(truncate(r.review, 70)) + '</div></div>' +
        '</div>';
      }).join('');
    }
  }
  box.innerHTML = html;
}

// ============================================================
// PRODUCT DETAIL
// ============================================================
async function openProduct(productId) {
  currentProduct = allProducts.find(function(p){ return p.id===productId; });
  if (!currentProduct) return;
  currentRating = 0; userRatingData = null;
  currentSort = 'recent'; currentFilter = 'all';
  showSection('detailSection');
  document.getElementById('breadcrumb').textContent = currentProduct.category + ' › ' + currentProduct.name;
  
  var cb = currentProduct.isCommunity ? '<span class="prod-badge" style="background:rgba(52,211,153,0.15);color:#34d399;border:1px solid rgba(52,211,153,0.3);padding:2px 6px;margin-bottom:8px;display:inline-block">✅ Verified Buyer Upload</span><br>' : '';
  
  var descRaw = currentProduct.description || '';
  var cleanFullDesc = escHtml(descRaw).replace(/'/g, '&#39;').replace(/"/g, '&quot;');
  var banShortDesc = descRaw.length > 150 ? escHtml(descRaw.substring(0, 150)) + '... <span style="color:var(--primary);cursor:pointer;font-weight:700;" onclick="this.parentElement.innerHTML=\'' + cleanFullDesc + '\'">See more</span>' : escHtml(descRaw);

  document.getElementById('productBanner').innerHTML =
    '<div class="ban-img-wrap"><img src="' + currentProduct.imageUrl + '" class="ban-img" alt=""></div>' +
    '<div>' + cb + '<div class="ban-name">' + escHtml(currentProduct.name) + '</div>' +
    '<span class="ban-cat">' + escHtml(currentProduct.category) + '</span>' +
    '<p class="ban-desc">' + banShortDesc + '</p></div>';
  resetForm();
  document.getElementById('sortSel').value   = 'recent';
  document.getElementById('filterSel').value = 'all';
  // Reset chat context for new product
  lastChatProductId = null;
  await loadReviews();
  loadAiSummary();
}

function goBackToProducts() {
  currentProduct = null;
  lastChatProductId = null;
  showProducts();
}

async function loadReviews() {
  showLoading('Loading reviews…');
  try {
    var data = await api('/ratings/' + currentProduct.id + '?sort=' + currentSort + '&filter=' + currentFilter);
    renderStats(data);
    userRatingData = null;
    for (var i = 0; i < data.ratings.length; i++) {
      if (data.ratings[i].user_id === currentUser.id) { userRatingData = data.ratings[i]; break; }
    }
    if (userRatingData) {
      document.getElementById('formTitle').textContent  = 'Your Rating';
      document.getElementById('submitBtn').textContent  = 'Update Rating';
      document.getElementById('editId').value           = userRatingData._id;
      setRating(userRatingData.rating);
      document.getElementById('reviewInput').value      = userRatingData.review;
      document.getElementById('charCount').textContent  = userRatingData.review.length;
      document.getElementById('cancelBtn').classList.remove('hidden');
    }
    renderReviews(data.ratings);
  } catch(err) {
    showToast('Error: ' + err.message, 'error');
  } finally { hideLoading(); }
}

function renderStats(data) {
  var avg = data.avg || 0;
  document.getElementById('avgNum').textContent   = avg > 0 ? avg.toFixed(1) : '—';
  document.getElementById('avgStars').innerHTML   = starsHTML(avg, 'lg');
  document.getElementById('avgLabel').textContent = data.count > 0
    ? data.count + ' review' + (data.count!==1?'s':'') : 'No ratings yet';
  var pill = document.getElementById('weightedPill');
  pill.textContent   = data.count > 0 ? '⚖️ Weighted: ' + data.weighted : '';
  pill.style.display = data.count > 0 ? '' : 'none';

  var dist = data.distribution || {};
  var total = data.count || 0;
  var colorMap = { 5:'fill5', 4:'fill4', 3:'fill3', 2:'fill2', 1:'fill1' };
  document.getElementById('distBars').innerHTML = [5,4,3,2,1].map(function(star) {
    var cnt = dist[star] || 0;
    var pct = total > 0 ? Math.round(cnt/total*100) : 0;
    return '<div class="dist-row"><span class="dist-lbl">' + star + '★</span>' +
      '<div class="dist-track"><div class="dist-fill ' + colorMap[star] + '" data-pct="' + pct + '" style="width:0"></div></div>' +
      '<span class="dist-cnt">' + cnt + '</span></div>';
  }).join('');

  requestAnimationFrame(function() {
    document.querySelectorAll('.dist-fill').forEach(function(bar) {
      bar.style.width = bar.getAttribute('data-pct') + '%';
    });
  });
}

function renderReviews(reviews) {
  var list = document.getElementById('reviewsList');
  if (!reviews || !reviews.length) {
    list.innerHTML = '<div class="no-reviews"><div class="big-icon">💬</div><p>No reviews yet — be the first!</p></div>';
    return;
  }
  list.innerHTML = reviews.map(function(r, idx) {
    var isOwn  = r.user_id === currentUser.id;
    var rvText = r.review
      ? '<p class="rv-text">' + escHtml(r.review) + '</p>'
      : '<p class="rv-notext">No written review.</p>';
    // Helpful button
    var helpfulActive = r.is_helpful ? ' active' : '';
    var helpfulIcon   = r.is_helpful ? '👍' : '👍';
    var helpfulBtn = isOwn ? '' :
      '<button class="helpful-btn' + helpfulActive + '" id="hbtn_' + r._id + '" onclick="voteHelpful(\'' + r._id + '\',this)">' +
        helpfulIcon + ' Helpful <span class="helpful-count">' + (r.helpful_count||0) + '</span>' +
      '</button>';
    var actions = isOwn
      ? '<button class="btn btn-sm btn-ghost" onclick="startEdit(\'' + r._id + '\',' + r.rating + ',' + JSON.stringify(r.review) + ')">✏️ Edit</button>' +
        '<button class="btn btn-sm btn-danger" onclick="deleteRating(\'' + r._id + '\')">🗑️ Delete</button>'
      : '';
      
    var trustB = getTrustBadge(r.author_trust || 0);

    return '<div class="review-card' + (isOwn?' review-own':'') + '" style="animation-delay:' + (idx*0.05) + 's">' +
      '<div class="rv-header">' +
        '<div class="rv-user">' +
          '<div class="rv-avt">' + r.username[0].toUpperCase() + '</div>' +
          '<div><div class="rv-name">' + escHtml(r.username) + (isOwn ? '<span class="rv-you">YOU</span>' : '') + 
          '<span class="trust-badge ' + trustB.class + '" title="' + (r.author_trust||0) + ' Trust Pts">' + trustB.icon + ' ' + trustB.label + '</span></div>' +
          '<div class="rv-time">' + timeAgo(r.createdAt) + '</div></div>' +
        '</div>' +
        '<div class="rv-meta"><div class="stars-row">' + starsHTML(r.rating,'sm') + '</div>' + sentimentBadge(r.sentiment) + '</div>' +
      '</div>' +
      rvText +
      '<div class="rv-actions">' + actions + helpfulBtn + '</div>' +
    '</div>';
  }).join('');
}

// ── 🤖 AI SUMMARY ────────────────────────────────────────────
async function loadAiSummary() {
  var card = document.getElementById('aiSummaryCard');
  var body = document.getElementById('aiSummaryContent');
  var loader = document.getElementById('aiAnalyzing');
  
  card.classList.remove('hidden');
  loader.classList.remove('hidden');
  
  try {
    var data = await api('/products/' + currentProduct.id + '/summary');
    if (!data.totalReviews) {
        card.classList.add('hidden');
        return;
    }
    
    // Legacy Keyword fallback
    var keywordsHtml = '';
    if (data.pros && data.pros.length) {
      keywordsHtml += '<div><div class="ai-pc-title">✅ Pros (Keywords)</div><div class="ai-keywords" style="display:flex;flex-wrap:wrap;gap:5px;margin-top:5px;">' +
        data.pros.map(function(k) { return '<span class="ai-kw ai-kw-pro" style="padding:2px 6px;background:rgba(16,185,129,0.1);font-size:11px;border-radius:4px;">' + escHtml(k.word) + '</span>'; }).join('') + '</div></div>';
    }

    // Gemini Enhancement Rendering
    var aiHtml = '';
    if (data.aiInsights) {
      var insights = data.aiInsights;
      var prosList = (insights.pros || []).map(function(p){ return '<div class="ai-pc-item">' + escHtml(p) + '</div>'; }).join('');
      var consList = (insights.cons || []).map(function(c){ return '<div class="ai-pc-item">' + escHtml(c) + '</div>'; }).join('');
      var worthCls = insights.isWorthIt ? 'worth-yes' : 'worth-no';
      var worthIcon = insights.isWorthIt ? '✅' : '⚠️';
      
      // Smart Insight: Confidence Level (Requirement #4)
      var confidence = data.totalReviews > 10 ? 'High' : data.totalReviews > 3 ? 'Medium' : 'Low';
      var confColor = confidence === 'High' ? '#10b981' : confidence === 'Medium' ? '#f59e0b' : '#ef4444';
      
      aiHtml = `
        <div class="ai-insight-section">
          <div style="font-size: 10px; color: var(--muted); margin-bottom: 5px; display: flex; justify-content: space-between;">
            <span>TOTAL REVIEWS: ${data.totalReviews}</span>
            <span style="color: ${confColor}; font-weight: 800;">CONFIDENCE: ${confidence}</span>
          </div>
          <div class="ai-verdict">${escHtml(insights.verdict)}</div>
          <div class="ai-proscons">
            <div class="ai-pc-col"><div class="ai-pc-title">Positive Highlights</div>${prosList}</div>
            <div class="ai-pc-col"><div class="ai-pc-title">Potential Drawbacks</div>${consList}</div>
          </div>
          <div class="ai-worth-it ${worthCls}">${worthIcon} Recommendation: ${insights.isWorthIt ? 'Recommended' : 'Caution Advised'}</div>
        </div>
      `;
    }

    body.innerHTML = aiHtml || keywordsHtml || '<p class="ai-no-data">Reviewing ' + data.totalReviews + ' review(s)… More insights soon.</p>';
    body.appendChild(loader); // Re-attach loader for next time
    loader.classList.add('hidden');
    card.classList.remove('hidden');
  } catch(e) { 
    console.error('AI Summary Render Error:', e); 
    loader.classList.add('hidden');
  }
}

// ── 🤖 AI CHATBOX (Dual Mode: General + Product-Specific) ────
var lastChatProductId = null;

function toggleChat() {
  var win = document.getElementById('aiChatWindow');
  isChatOpen = !isChatOpen;
  win.classList.toggle('hidden', !isChatOpen);
  if (isChatOpen) {
    document.getElementById('chatInput').focus();
    // Update welcome message based on context
    updateChatContext();
    // Auto-scroll to bottom
    var msgs = document.getElementById('chatMessages');
    msgs.scrollTop = msgs.scrollHeight;
  }
}

function updateChatContext() {
  var newProductId = currentProduct ? currentProduct.id : null;
  // If context changed, reset chat
  if (newProductId !== lastChatProductId) {
    lastChatProductId = newProductId;
    chatHistory = [];
    var container = document.getElementById('chatMessages');
    container.innerHTML = '';
    if (currentProduct) {
      addChatMessage('ai', 'Hi! I\'m your SmartRate AI assistant. Ask me anything about "' + currentProduct.name + '" — I\'ll answer based on real customer reviews!');
    } else {
      addChatMessage('ai', 'Hello! I\'m your SmartRate AI assistant. Ask me about any product, compare items, or get recommendations based on real reviews!');
    }
  }
}

function handleChatKey(e) { if (e.key === 'Enter') sendChatMessage(); }

async function sendChatMessage() {
  var input = document.getElementById('chatInput');
  var text = input.value.trim();
  if (!text) return;
  
  // Add user message to UI
  addChatMessage('user', text);
  input.value = '';
  
  // Add AI "thinking" indicator
  var thinkingId = 'thinking_' + Date.now();
  var container = document.getElementById('chatMessages');
  var thinkMsg = document.createElement('div');
  thinkMsg.id = thinkingId;
  thinkMsg.className = 'ai-thinking';
  thinkMsg.innerHTML = '<div class="dot"></div><div class="dot"></div><div class="dot"></div>';
  container.appendChild(thinkMsg);
  container.scrollTop = container.scrollHeight;
  
  try {
    // Dual mode: product-specific or general
    var chatEndpoint = currentProduct ? '/chat/' + currentProduct.id : '/chat/general';
    var data = await api(chatEndpoint, 'POST', {
      message: text,
      history: chatHistory
    });
    
    // Remove thinking indicator
    var indicator = document.getElementById(thinkingId);
    if (indicator) indicator.remove();
    
    // Typing Animation
    typeChatMessage('ai', data.text);
    
    // Update history
    chatHistory.push({ role: 'user', text: text });
    chatHistory.push({ role: 'ai', text: data.text });
    if (chatHistory.length > 10) chatHistory.shift();
    
  } catch (err) {
    var indicator = document.getElementById(thinkingId);
    if (indicator) indicator.remove();
    addChatMessage('ai', 'Sorry, I hit a snag. Please try again!');
  }
}

function typeChatMessage(role, text) {
  var container = document.getElementById('chatMessages');
  var msg = document.createElement('div');
  msg.className = 'chat-msg ' + (role === 'ai' ? 'ai-msg' : 'user-msg');
  container.appendChild(msg);
  
  let i = 0;
  function type() {
    if (i < text.length) {
      msg.textContent += text.charAt(i);
      i++;
      container.scrollTop = container.scrollHeight;
      setTimeout(type, 20); // Typing speed
    }
  }
  type();
}

function addChatMessage(role, text, id) {
  var container = document.getElementById('chatMessages');
  var msg = document.createElement('div');
  msg.className = 'chat-msg ' + (role === 'ai' ? 'ai-msg' : 'user-msg');
  if (id) msg.id = id;
  msg.textContent = text;
  container.appendChild(msg);
  container.scrollTop = container.scrollHeight;
}

// ── STAR PICKER ──────────────────────────────────────────────
var starLabels = ['','Poor 😞','Fair 😑','Good 🙂','Great 😊','Excellent 🤩'];

function hoverStar(val) {
  document.querySelectorAll('.sp').forEach(function(s, i) { s.classList.toggle('hover', i < val); });
}
function unhoverStar() {
  document.querySelectorAll('.sp').forEach(function(s) { s.classList.remove('hover'); });
}
function setRating(val) {
  currentRating = val;
  document.querySelectorAll('.sp').forEach(function(s, i) {
    s.classList.remove('hover');
    s.classList.toggle('sel', i < val);
  });
  document.getElementById('starLabel').textContent = starLabels[val] || '';
  checkMismatch();
}

// ── 🧠 LIVE SENTIMENT ────────────────────────────────────────
function onReviewInput(el) {
  var text = el.value;
  document.getElementById('charCount').textContent = text.length;
  clearTimeout(sentimentTimer);
  if (text.trim().length < 5) {
    document.getElementById('sentimentPanel').classList.add('hidden');
    document.getElementById('mismatchWarn').classList.add('hidden');
    return;
  }
  sentimentTimer = setTimeout(async function() {
    try {
      var data = await fetch(API + '/analyze', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ text: text })
      }).then(function(r){ return r.json(); });
      lastSentiment = data.sentiment;
      renderLiveSentiment(data);
      checkMismatch();
    } catch(e) { /* ignore */ }
  }, 350);
}

function renderLiveSentiment(data) {
  var panel    = document.getElementById('sentimentPanel');
  var sentEl   = document.getElementById('spSentiment');
  var confEl   = document.getElementById('spConf');
  var kwEl     = document.getElementById('spKeywords');
  var icons    = { positive:'😊', negative:'😞', neutral:'😐' };
  var labels   = { positive:'Positive', negative:'Negative', neutral:'Neutral' };
  var clsMap   = { positive:'sp-positive', negative:'sp-negative', neutral:'sp-neutral' };
  sentEl.className  = 'sp-sentiment ' + clsMap[data.sentiment];
  sentEl.innerHTML  = icons[data.sentiment] + ' ' + labels[data.sentiment];
  confEl.textContent = data.confidence > 0 ? data.confidence + '% confidence' : '';
  kwEl.innerHTML = (data.keywords||[]).map(function(k){
    return '<span class="sp-kw">' + escHtml(k.word) + '</span>';
  }).join('');
  panel.classList.remove('hidden');
}

function checkMismatch() {
  var warn = document.getElementById('mismatchWarn');
  if (!currentRating || !lastSentiment) { warn.classList.add('hidden'); return; }
  var mismatch = (lastSentiment === 'positive' && currentRating <= 2) ||
                 (lastSentiment === 'negative' && currentRating >= 4);
  if (mismatch) {
    document.getElementById('mismatchSentimentLabel').textContent = lastSentiment;
    warn.classList.remove('hidden');
  } else {
    warn.classList.add('hidden');
  }
}

// ── RATING FORM ──────────────────────────────────────────────
async function submitRating() {
  if (!currentRating) { showToast('Please select a star rating!', 'error'); return; }
  var review = document.getElementById('reviewInput').value.trim();
  var editId = document.getElementById('editId').value;
  showLoading(editId ? 'Updating…' : 'Submitting…');
  try {
    var data;
    if (editId) {
      data = await api('/ratings/' + editId, 'PUT', { rating:currentRating, review:review });
      showToast('Rating updated! ✅');
    } else {
      data = await api('/rate', 'POST', { product_id:currentProduct.id, rating:currentRating, review:review });
      showToast('Rating submitted! 🎉');
    }
    renderStats(data);
    var idx = allProducts.findIndex(function(p){ return p.id===currentProduct.id; });
    if (idx !== -1) allProducts[idx] = Object.assign({}, allProducts[idx], data);
    await loadReviews();
    loadAiSummary();
  } catch(err) {
    showToast(err.message, 'error');
  } finally { hideLoading(); }
}

function startEdit(id, rating, review) {
  document.getElementById('editId').value          = id;
  document.getElementById('reviewInput').value     = review;
  document.getElementById('charCount').textContent = review.length;
  document.getElementById('formTitle').textContent = 'Edit Your Rating';
  document.getElementById('submitBtn').textContent = 'Update Rating';
  document.getElementById('cancelBtn').classList.remove('hidden');
  setRating(rating);
  document.querySelector('.rate-card').scrollIntoView({ behavior:'smooth', block:'center' });
}

function cancelEdit() { resetForm(); }

function resetForm() {
  currentRating = 0; lastSentiment = 'neutral';
  document.getElementById('editId').value          = '';
  document.getElementById('reviewInput').value     = '';
  document.getElementById('charCount').textContent = '0';
  document.getElementById('starLabel').textContent = 'Select a rating';
  document.getElementById('formTitle').textContent = 'Rate This Product';
  document.getElementById('submitBtn').textContent = 'Submit Rating';
  document.getElementById('cancelBtn').classList.add('hidden');
  document.getElementById('sentimentPanel').classList.add('hidden');
  document.getElementById('mismatchWarn').classList.add('hidden');
  document.querySelectorAll('.sp').forEach(function(s){ s.classList.remove('sel','hover'); });
}

async function deleteRating(id) {
  if (!confirm('Delete your rating? This cannot be undone.')) return;
  showLoading('Deleting…');
  try {
    var data = await api('/ratings/' + id, 'DELETE');
    showToast('Rating deleted.');
    userRatingData = null;
    renderStats(data);
    var idx = allProducts.findIndex(function(p){ return p.id===currentProduct.id; });
    if (idx !== -1) allProducts[idx] = Object.assign({}, allProducts[idx], data);
    resetForm();
    await loadReviews();
    loadAiSummary();
  } catch(err) {
    showToast(err.message, 'error');
  } finally { hideLoading(); }
}

// ── 👍 HELPFUL VOTING ────────────────────────────────────────
async function voteHelpful(ratingId, btn) {
  try {
    var data = await api('/ratings/' + ratingId + '/helpful', 'POST');
    var countEl = btn.querySelector('.helpful-count');
    if (countEl) countEl.textContent = data.helpful_count;
    btn.classList.toggle('active', data.is_helpful);
    showToast(data.is_helpful ? 'Marked as helpful 👍' : 'Vote removed', 'info');
  } catch(err) {
    showToast(err.message, 'error');
  }
}

// ── 📊 USER STATS ────────────────────────────────────────────
async function showStats() {
  document.getElementById('statsModal').classList.remove('hidden');
  document.getElementById('statsContent').innerHTML = '<div class="stats-loading">Loading your stats…</div>';
  try {
    var data = await api('/user/stats');
    renderStats2(data);
  } catch(err) {
    document.getElementById('statsContent').innerHTML = '<div class="stats-loading">Could not load stats.</div>';
  }
}

function closeStats() {
  document.getElementById('statsModal').classList.add('hidden');
}

function renderStats2(data) {
  if (data.total === 0) {
    document.getElementById('statsContent').innerHTML =
      '<div class="stats-loading">You haven\'t rated anything yet. Start exploring! 🚀</div>';
    return;
  }
  var sent = data.sentimentBreakdown || {};
  var totalSent = (sent.positive||0) + (sent.neutral||0) + (sent.negative||0) || 1;
  var myTb = getTrustBadge(data.trustScore || 0);

  var recentHtml = (data.recentActivity||[]).map(function(r) {
    return '<div class="recent-item">' +
      '<div class="recent-img-wrap"><img src="' + r.productImageUrl + '" class="recent-img" alt=""></div>' +
      '<span class="recent-name">' + escHtml(r.productName) + '</span>' +
      '<span class="recent-rating">★'.repeat(r.rating) + ' ' + r.rating + '.0</span>' +
    '</div>';
  }).join('');
  document.getElementById('statsContent').innerHTML =
    '<div class="stat-block">' +
      '<div class="stat-block-title">Your Trust Rank</div>' +
      '<div class="stat-big trust-rank-big ' + myTb.class + '">' + myTb.icon + ' ' + myTb.label + '</div>' +
      '<div class="stat-label" style="margin-top:6px">' + (data.trustScore||0) + ' trust points</div>' +
    '</div>' +
    '<div class="stat-block">' +
      '<div class="stat-block-title">Total Ratings Given</div>' +
      '<div class="stat-big">' + data.total + '</div>' +
    '</div>' +
    '<div class="stat-block">' +
      '<div class="stat-block-title">Your Average Rating</div>' +
      '<div class="stat-big" style="font-size:28px">' + data.avgGiven + ' ★</div>' +
    '</div>' +
    '<div class="stat-block">' +
      '<div class="stat-block-title">Helpful Votes Received</div>' +
      '<div style="font-size:22px;font-weight:800;color:#34d399">👍 ' + (data.helpfulReceived||0) + '</div>' +
    '</div>' +
    '<div class="stat-block">' +
      '<div class="stat-block-title">Sentiment Breakdown</div>' +
      '<div class="sentiment-row">' +
        '<div class="sent-chip sent-pos">😊<br>' + Math.round((sent.positive||0)/totalSent*100) + '%<br><small>Positive</small></div>' +
        '<div class="sent-chip sent-neu">😐<br>' + Math.round((sent.neutral||0)/totalSent*100)  + '%<br><small>Neutral</small></div>' +
        '<div class="sent-chip sent-neg">😞<br>' + Math.round((sent.negative||0)/totalSent*100) + '%<br><small>Negative</small></div>' +
      '</div>' +
    '</div>' +
    '<div class="stat-block">' +
      '<div class="stat-block-title">Recent Activity</div>' +
      recentHtml +
    '</div>';
}

async function onSort(val)   { currentSort   = val; await loadReviews(); }
async function onFilter(val) { currentFilter = val; await loadReviews(); }

// ── UPLOAD PAGE ──────────────────────────────────────────────
function showUploadModal() {
  showSection('uploadSection');
}
function closeUploadModal() {
  document.getElementById('uploadForm').reset();
  document.getElementById('prodPreview').classList.add('hidden');
  document.getElementById('rectPreview').classList.add('hidden');
  showProducts();
}
function previewUpload(input, previewId) {
  var preview = document.getElementById(previewId);
  if (input.files && input.files[0]) {
    var reader = new FileReader();
    reader.onload = function(e) {
      preview.src = e.target.result;
      preview.classList.remove('hidden');
    };
    reader.readAsDataURL(input.files[0]);
  }
}
async function handleUpload(e) {
  e.preventDefault();
  var name = document.getElementById('upName').value.trim();
  var cat = document.getElementById('upCat').value.trim();
  var desc = document.getElementById('upDesc').value.trim();
  var prodFile = document.getElementById('upProdImg').files[0];
  var rectFile = document.getElementById('upReceiptImg').files[0];
  
  if (!prodFile || !rectFile) return showToast('Both images are required', 'error');

  showLoading('Uploading & Verifying…');
  try {
    var toBase64 = function(f) {
      return new Promise(function(res, rej) {
        var rd = new FileReader();
        rd.readAsDataURL(f);
        rd.onload = function() { res(rd.result); };
        rd.onerror = function(err) { rej(err); };
      });
    };
    var prodB64 = await toBase64(prodFile);
    var rectB64 = await toBase64(rectFile);

    var res = await api('/community/products', 'POST', {
      name: name, category: cat, description: desc, productBase64: prodB64, receiptBase64: rectB64
    });
    showToast(res.message);
    closeUploadModal();
    showProducts();
  } catch(err) {
    showToast(err.message, 'error');
  } finally { hideLoading(); }
}

// ── Admin Functions ───────────────────────────────────────────
function showAdminSection() {
  showSection('adminSection');
  loadAdminUsers();
}

async function loadAdminUsers() {
  try {
    showLoading('Loading Users...');
    const users = await api('/api/admin/users');
    let html = `<h3>Manage Users</h3><table class="admin-table">
      <tr><th>Username</th><th>Email</th><th>Role</th><th>Status</th><th>Action</th></tr>`;
    users.forEach(u => {
      let status = u.banned ? '<span class="s-badge s-negative">Banned</span>' : '<span class="s-badge s-positive">Active</span>';
      let action = u.role === 'admin' ? '-' : `<button class="btn btn-outline-sm" onclick="toggleBan('${u._id}')">${u.banned ? 'Unban' : 'Ban'}</button>`;
      html += `<tr><td>${escHtml(u.username)}</td><td>${escHtml(u.email)}</td><td>${u.role}</td><td>${status}</td><td>${action}</td></tr>`;
    });
    html += `</table>`;
    document.getElementById('adminContent').innerHTML = html;
  } catch (e) {
    showToast(e.message, 'error');
  } finally { hideLoading(); }
}

async function loadAdminRatings() {
  try {
    showLoading('Loading Ratings...');
    const ratings = await api('/api/admin/ratings');
    let html = `<h3>Manage Reviews</h3><table class="admin-table">
      <tr><th>User</th><th>Rating</th><th>Review</th><th>Action</th></tr>`;
    ratings.forEach(r => {
      html += `<tr><td>${escHtml(r.username)}</td><td>${r.rating} ⭐</td><td>${escHtml(truncate(r.review, 50))}</td>
        <td><button class="btn btn-outline-sm s-negative" style="border-color:var(--danger); color:var(--danger)" onclick="deleteAdminRating('${r._id}')">Delete</button></td></tr>`;
    });
    html += `</table>`;
    document.getElementById('adminContent').innerHTML = html;
  } catch (e) {
    showToast(e.message, 'error');
  } finally { hideLoading(); }
}

async function toggleBan(id) {
  try {
    const res = await api('/api/admin/users/' + id + '/ban', 'PUT');
    showToast(res.banned ? 'User banned' : 'User unbanned');
    loadAdminUsers();
  } catch (e) { showToast(e.message, 'error'); }
}

async function deleteAdminRating(id) {
  if(!confirm('Are you sure you want to delete this review?')) return;
  try {
    await api('/api/admin/ratings/' + id, 'DELETE');
    showToast('Review deleted');
    loadAdminRatings();
  } catch (e) { showToast(e.message, 'error'); }
}

async function loadAdminProducts() {
  try {
    showLoading('Loading Products...');
    const products = await api('/api/admin/products');
    let html = `<h3>Manage Community Products</h3><table class="admin-table">
      <tr><th>Image</th><th>Name</th><th>Category</th><th>Action</th></tr>`;
    products.forEach(p => {
      html += `<tr>
        <td><img src="${p.imageUrl}" style="width:40px; height:40px; object-fit:cover; border-radius:4px;"></td>
        <td>${escHtml(p.name)}</td>
        <td>${escHtml(p.category)}</td>
        <td><button class="btn btn-outline-sm s-negative" style="border-color:var(--danger); color:var(--danger)" onclick="deleteAdminProduct('${p._id}')">Delete</button></td>
      </tr>`;
    });
    html += `</table>`;
    document.getElementById('adminContent').innerHTML = html;
  } catch (e) {
    showToast(e.message, 'error');
  } finally { hideLoading(); }
}

async function deleteAdminProduct(id) {
  if(!confirm('Are you sure you want to delete this product? This will remove it from the catalog immediately.')) return;
  try {
    await api('/api/admin/products/' + id, 'DELETE');
    showToast('Product deleted');
    loadAdminProducts();
  } catch (e) { showToast(e.message, 'error'); }
}