require('dotenv').config();
const { GoogleGenerativeAI } = require('@google/generative-ai');

const genAI = new GoogleGenerativeAI(process.env.GOOGLE_AI_KEY);
const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });

async function run() {
  try {
    const chat = model.startChat({history: [], generationConfig: { maxOutputTokens: 800 }});
    const contextPrompt = `CONTEXT FOR PRODUCT '1':\n- Average Rating: 0.0/5\nUSER QUESTION: 'hello'`;
    const result = await chat.sendMessage(contextPrompt);
    console.log('SUCCESS:', result.response.text());
  } catch (e) {
    console.error('FAILED:', e);
  }
}
run();
