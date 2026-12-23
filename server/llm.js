import "dotenv/config";
import { GoogleGenAI, ApiError as GeminiError } from "@google/genai";
import Groq from "groq-sdk";
import OpenAI from "openai";

// Clients are created on first use, so only the providers you actually
// select (CHAT_PROVIDER / EMBED_PROVIDER) need an API key in .env.
function requireKey(name) {
  const key = process.env[name];
  if (!key) {
    const err = new Error(`${name} is not set in .env (needed by the selected provider)`);
    err.code = "missing_api_key";
    throw err;
  }
  return key;
}

let gemini, groq, openai;
const getGemini = () => (gemini ??= new GoogleGenAI({ apiKey: requireKey("GEMINI_API_KEY") }));
const getGroq = () => (groq ??= new Groq({ apiKey: requireKey("GROQ_API_KEY") }));
const getOpenAI = () => (openai ??= new OpenAI({ apiKey: requireKey("OPENAI_API_KEY") }));

// Turns an AI provider failure into { status, message } that is safe to show users.
// Returns null when the error did not come from the AI provider.
export function describeAIError(err) {
  const isAIError =
    err instanceof OpenAI.APIError ||
    err instanceof Groq.APIError ||
    err instanceof GeminiError ||
    err?.code === "missing_api_key" ||
    err?.message === "fetch failed"; // Gemini network failure
  if (!isAIError) return null;

  const { status, code } = err;
  if (code === "insufficient_quota")
    return { status: 503, message: "The AI service has reached its usage limit. Please try again later." };
  if (status === 429 || code === "rate_limit_exceeded")
    return { status: 429, message: "The AI service is getting too many requests. Please wait a minute and try again." };
  if (code === "context_length_exceeded" || status === 413)
    return { status: 400, message: "This is too long for the AI to process. Please try something shorter." };
  if (code === "missing_api_key" || code === "model_not_found" || [401, 403, 404].includes(status))
    return { status: 503, message: "The AI service is not set up correctly. Please contact the site owner." };
  if (status >= 400 && status < 500)
    return { status: 502, message: "The AI service could not process this request. Please try rephrasing it." };
  return { status: 503, message: "The AI service is temporarily unavailable. Please try again in a few minutes." };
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
  const res = await getGemini().models.embedContent({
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
  const stream = await getGemini().models.generateContentStream({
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
  const stream = await getGroq().chat.completions.create({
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
    model: process.env.OPENAI_MODEL || "gpt-6.1-terra",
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
