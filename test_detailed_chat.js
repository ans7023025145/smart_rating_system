require('dotenv').config();
const { GoogleGenerativeAI } = require('@google/generative-ai');
const mongoose = require('mongoose');

mongoose.connect(process.env.MONGO_URI).then(async () => {
  const RatingSchema = new mongoose.Schema({product_id: String, review: String, rating: Number});
  const Rating = mongoose.model('Rating', RatingSchema);
  
  const productId = '1';
  const message = 'hello';
  const history = [{role: 'user', text: 'hello'}, {role: 'ai', text: 'Hi there.'}];
  
  const reviews = await Rating.find({ product_id: productId });
  const withReview = reviews.filter(r => r.review);
  const totalReviews = reviews.length;
  let avgRating = 0; let posCount = 0; let negCount = 0;
  
  if (totalReviews > 0) {
    avgRating = (reviews.reduce((s, r) => s + r.rating, 0) / totalReviews).toFixed(1);
    posCount = reviews.filter(r => r.rating >= 4).length;
    negCount = reviews.filter(r => r.rating <= 2).length;
  }
  
  const keywords = [...new Set(withReview.flatMap(r => r.review.toLowerCase().split(/\s+/)).filter(w => w.length > 4))].slice(0, 12);
  
  const systemPrompt = `CONTEXT FOR PRODUCT "${productId}":
- Average Rating: ${avgRating}/5
- Positive Reviews (>=4★): ${posCount}
- Negative Reviews (<=2★): ${negCount}
- Total Reviews: ${totalReviews}
- Sample Keywords: ${keywords.join(', ')}
- Customer Feedback: ${withReview.map(r => r.review).slice(0, 8).join(' | ')}

GOAL:
1. Summarize opinions based ONLY on data provided.
2. Highlight specific pros and cons.
3. Recommend: (Buy / Average / Avoid).
4. Be direct but conversational.`;

  const genAI = new GoogleGenerativeAI(process.env.GOOGLE_AI_KEY);
  const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash', systemInstruction: systemPrompt });
  
  const chat = model.startChat({
    history: (history || []).map(h => ({
      role: h.role === 'ai' ? 'model' : 'user',
      parts: [{ text: h.text }]
    })),
    generationConfig: { maxOutputTokens: 800 }
  });
  
  try {
    const result = await chat.sendMessage(message);
    console.log("RESPONSE:", result.response.text());
  } catch(e) {
    console.error('SEND ERROR:', e);
  }
  mongoose.connection.close();
}).catch(e=>console.error('MONGO ERR', e));
