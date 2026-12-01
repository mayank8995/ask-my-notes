import "dotenv/config";
import { GoogleGenAI } from "@google/genai";
import Groq from "groq-sdk";
import OpenAI from "openai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

// Created lazily so the server still boots on gemini/groq without an OpenAI key.
let openai;
function getOpenAI() {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error(
      "OPENAI_API_KEY is not set (needed for the OpenAI chat/embedding provider)",
    );
  }
  return (openai ??= new OpenAI({ apiKey: process.env.OPENAI_API_KEY }));
}

// Must match numDimensions of the Atlas "vector_index".
const EMBED_DIMENSIONS = 768;

const embedProvider = (process.env.EMBED_PROVIDER || "openai").toLowerCase();
if (!["openai", "gemini"].includes(embedProvider)) {
  throw new Error(
    `Unknown EMBED_PROVIDER "${embedProvider}". Use openai or gemini`,
  );
}

export const EMBED_MODEL =
  embedProvider === "openai"
    ? process.env.OPENAI_EMBED_MODEL || "text-embedding-3-small"
    : "gemini-embedding-001";

export async function embed(texts, taskType = "RETRIEVAL_DOCUMENT") {
  if (embedProvider === "openai") {
    // OpenAI has no taskType; documents and queries share one space.
    const res = await getOpenAI().embeddings.create({
      model: EMBED_MODEL,
      input: texts,
      dimensions: EMBED_DIMENSIONS,
    });
    return res.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
  }
  const res = await ai.models.embedContent({
    model: EMBED_MODEL,
    contents: texts,
    config: { outputDimensionality: EMBED_DIMENSIONS, taskType },
  });
  return res.embeddings.map((e) => e.values);
}

export async function* geminiChatStream(system, messages) {
  //   const stream = await ai.models.generateContentStream({
  //     model: process.env.GEMINI_MODEL || "gemini-3.8-flash",
  //     contents: messages.map((m) => ({
  //       role: m.role === "assistant" ? "model" : "user",
  //       // gemini calling the assistant model
  //       parts: [{ text: m.content }],
  //     })),
  //     config: { systemInstruction: system },
  //   });

  //   for await (const chunk of stream) {
  //     if (chunk.text) yield chunk.text;
  //   }
  const stream = await ai.models.generateContentStream({
    model: process.env.GEMINI_MODEL || "gemini-3.8-flash",
    contents: messages.map((m) => ({
      role: m.role === "assistant" ? "model" : "user", // Gemini calls the assistant "model"
      parts: [{ text: m.content }],
    })),
    config: { systemInstruction: system },
  });
  for await (const chunk of stream) {
    if (chunk.text) yield chunk.text;
  }
}

async function* groqChatStream(system, messages) {
  const stream = await groq.chat.completions.create({
    model: process.env.GROQ_INHERENT_MODEL || "llama-3.1-8b-instant", // check console.groq.com/docs/models for current names
    messages: [{ role: "system", content: system }, ...messages], // same OpenAI-style roles you already use
    stream: true,
  });
  for await (const chunk of stream) {
    const text = chunk.choices[0]?.delta?.content;
    if (text) yield text;
  }
}

async function* openaiChatStream(system, messages) {
  const stream = await getOpenAI().chat.completions.create({
    model: process.env.OPENAI_MODEL || "gpt-5-mini",
    messages: [{ role: "system", content: system }, ...messages],
    stream: true,
  });
  for await (const chunk of stream) {
    const text = chunk.choices[0]?.delta?.content;
    if (text) yield text;
  }
}

// CHAT_PROVIDER: "openai" (default) | "gemini" | "groq"
const providers = {
  openai: openaiChatStream,
  gemini: geminiChatStream,
  groq: groqChatStream,
};

const provider = (process.env.CHAT_PROVIDER || "openai").toLowerCase();
if (!providers[provider]) {
  throw new Error(
    `Unknown CHAT_PROVIDER "${provider}". Use one of: ${Object.keys(providers).join(", ")}`,
  );
}

export const chatStream = providers[provider];
