require('dotenv').config();
const { GoogleGenerativeAI } = require("@google/generative-ai");

async function listModels() {
  const key = process.env.GOOGLE_AI_KEY;
  const genAI = new GoogleGenerativeAI(key);
  try {
    // Note: listModels is not directly on the genAI instance in some versions
    // It's usually a separate call or depends on the environment
    // For @google/generative-ai, it might not be exposed easily this way
    console.log("Checking model access...");
    
    // Let's try gemini-1.5-pro
    console.log("Trying gemini-2.5-flash...");
    const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });
    const result = await model.generateContent("Hi");
    console.log("SUCCESS (1.5 pro):", result.response.text());
  } catch (e) {
    console.error("FAILED (1.5 pro):", e.message);
  }
}

listModels();
  