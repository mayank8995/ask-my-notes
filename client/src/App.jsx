import { useEffect, useRef, useState } from "react";
import "./App.css";
import { onAuthStateChanged } from "firebase/auth";
import {
  auth,
  login,
  logout,
  authHeaders,
  prepareLogin,
  loginErrorMessage,
} from "./firebase";

const API = import.meta.env.VITE_API_URL;

function getUserId() {
  let id = localStorage.getItem("userId");
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem("userId", id);
  }
  return id;
}
const MCP_ON = import.meta.env.VITE_MCP_ENABLED === "true";

// Calls the API and returns its JSON. Throws an Error whose message can be shown to the user.
async function callApi(path, options = {}) {
  const headers = await authHeaders();
  let res;
  try {
    res = await fetch(`${API}${path}`, { ...options, headers });
  } catch {
    throw new Error("Could not reach the server. Please try again.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data)
    throw new Error(data?.error ?? "Something went wrong. Please try again.");
  return data;
}

const Spinner = () => <span className="spinner" aria-hidden="true" />;

function App() {
  // Track the signed-in user, and load files once they're known:
  const [user, setUser] = useState(undefined); // undefined = still checking
  const [files, setFiles] = useState([]);
  const [status, setStatus] = useState(null); // { text, error? }
  const [notesAction, setNotesAction] = useState(""); // "loading" | "uploading" | "deleting"
  const [loadError, setLoadError] = useState("");
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const stopRef = useRef(null);
  const [mcpKey, setMcpKey] = useState("");
  const [mcpBusy, setMcpBusy] = useState(false);
  const [mcpError, setMcpError] = useState("");
  const [mcpCopied, setMcpCopied] = useState(false);
  const [loginError, setLoginError] = useState("");

  useEffect(
    () =>
      onAuthStateChanged(auth, (u) => {
        setUser(u);

        setFiles([]);
        setMessages([]);
        setInput("");
        setBusy(false);
        setStatus(null);
        setLoadError("");
        setMcpKey("");
        setMcpError("");

        if (u) loadFiles();
        else prepareLogin();
      }),
    [],
  );

  async function onLogin() {
    setLoginError("");
    try {
      await login();
    } catch (err) {
      console.error(err);
      setLoginError(loginErrorMessage(err));
    }
  }

  async function createMcpKey() {
    setMcpBusy(true);
    setMcpError("");
    setMcpCopied(false);
    try {
      setMcpKey((await callApi("/api/mcp-key", { method: "POST" })).key);
    } catch (err) {
      setMcpError(err.message);
    } finally {
      setMcpBusy(false);
    }
  }

  async function copyMcpKey() {
    try {
      await navigator.clipboard.writeText(mcpKey);
      setMcpCopied(true);
    } catch {
      // clipboard not allowed: the key stays on screen to copy by hand
    }
  }

  async function loadFiles() {
    setNotesAction((action) => action || "loading"); // keep "uploading" if that called us
    setLoadError("");
    try {
      setFiles(await callApi("/api/files"));
    } catch (err) {
      setLoadError(err.message);
    } finally {
      setNotesAction("");
    }
  }

  async function onUpload(e) {
    const picker = e.target;
    if (!picker.files.length) return;
    const form = new FormData();
    for (const f of picker.files) form.append("files", f);

    setNotesAction("uploading");
    setStatus(null);
    try {
      const { summary } = await callApi("/api/upload", {
        method: "POST",
        body: form,
      });
      await loadFiles();
      setStatus({
        text: `Added: ${summary.map((s) => `${s.file} (${s.chunks} chunks)`).join(", ")}`,
      });
    } catch (err) {
      setStatus({ text: err.message, error: true });
    } finally {
      picker.value = ""; // lets the user pick the same file again
      setNotesAction("");
    }
  }

  async function deleteAll() {
    setNotesAction("deleting");
    setStatus(null);
    try {
      await callApi("/api/files", { method: "DELETE" });
      setFiles([]);
      setStatus({ text: "All notes deleted" });
    } catch (err) {
      setStatus({ text: `Notes not deleted. ${err.message}`, error: true });
    } finally {
      setNotesAction("");
    }
  }

  async function send() {
    if (!input.trim() || busy) return;
    const history = [...messages, { role: "user", content: input }];
    setMessages([...history, { role: "assistant", content: "" }]);
    setInput("");
    setBusy(true);
    const controller = new AbortController();
    stopRef.current = controller;
    let answer = "";
    try {
      const res = await fetch(`${API}/api/chat`, {
        method: "POST",
        headers: {
          ...(await authHeaders()),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ messages: history }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error((await res.json()).error);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        answer += decoder.decode(value, { stream: true });
        setMessages([...history, { role: "assistant", content: answer }]);
      }
    } catch (err) {
      if (err.name !== "AbortError") {
        setMessages([
          ...history,
          { role: "assistant", content: `Error: ${err.message}` },
        ]);
      } else if (!answer) {
        setMessages(history); // stopped before any text arrived: drop the empty bubble
      }
    } finally {
      setBusy(false);
    }
  }

  if (user === undefined)
    return (
      <div className="auth">
        <p className="loading">
          <Spinner /> Loading...
        </p>
      </div>
    );
  if (!user)
    return (
      <div className="auth">
        <div className="card auth-card">
          <h1>Ask My Notes</h1>
          <p>
            Upload your notes, ask questions, and get answers that cite the file
            they came from.
          </p>
          <div className="auth-why">
            <h2>Why do I need to sign in?</h2>
            <ul>
              <li>
                <b>Keep your notes separate.</b> Your account links your notes to
                you, so other users can't search them.
              </li>
              <li>
                <b>Find them again.</b> Your uploaded notes are there when you
                come back, on any device.
              </li>
              <li>
                <b>Stay in control.</b> You can delete all your notes at any
                time.
              </li>
            </ul>
          </div>
          <button className="btn" onClick={onLogin}>
            Sign in with Google
          </button>
          {loginError && (
            <p className="auth-error" role="alert">
              {loginError}
            </p>
          )}
          <p className="auth-note">
            You sign in through Google, so we never see your password. The text
            of your notes and your questions are sent to an AI provider to
            create answers.
          </p>
        </div>
      </div>
    );
  return (
    <div className="app">
      <header className="header">
        <h2>Ask My Notes</h2>
        <div className="user">
          <span className="user-email">Signed in as {user.email}</span>
          <button className="btn-secondary" onClick={logout}>
            Sign out
          </button>
          {MCP_ON && user && (
            <button
              className="btn-secondary"
              onClick={createMcpKey}
              disabled={mcpBusy}
            >
              {mcpBusy && <Spinner />}
              {mcpBusy ? "Creating key..." : "Get MCP key"}
            </button>
          )}
        </div>
      </header>
      {mcpError && (
        <p className="status error" role="alert">
          Could not create the MCP key. {mcpError}
        </p>
      )}
      {mcpKey && (
        <section className="card">
          <h3 className="card-title">Your MCP key</h3>
          <p className="hint">
            Copy it now, it is shown only once. Any key you created before has
            stopped working.
          </p>
          <code className="mcp-key">{mcpKey}</code>
          <div className="actions">
            <button className="btn-secondary" onClick={() => setMcpKey("")}>
              Close
            </button>
            <button className="btn" onClick={copyMcpKey}>
              {mcpCopied ? "Copied" : "Copy key"}
            </button>
          </div>
        </section>
      )}
      <section className="card">
        <h3 className="card-title">Your notes</h3>
        <input
          className="file"
          type="file"
          multiple
          accept=".txt,.md,.docx"
          onChange={onUpload}
          disabled={!!notesAction}
        />
        <p className="hint">
          ⓘ Up to 5 files at a time · max 10 MB each · .txt, .md, .docx
        </p>
        <div role="status">
          {notesAction === "loading" && (
            <p className="status">
              <Spinner /> Loading your notes...
            </p>
          )}
          {notesAction === "uploading" && (
            <p className="status">
              <Spinner /> Uploading and indexing. Large files can take a minute...
            </p>
          )}
          {!notesAction && status && (
            <p className={`status ${status.error ? "error" : ""}`}>
              {status.text}
            </p>
          )}
          {!notesAction && loadError && (
            <p className="status error">
              Could not load your notes. {loadError}{" "}
              <button className="btn-link" onClick={loadFiles}>
                Try again
              </button>
            </p>
          )}
        </div>
        <ul
          className={`file-list ${notesAction === "deleting" ? "deleting" : ""}`}
        >
          {files?.map((f) => (
            <li key={f.file}>
              {f.file} <span>{f.chunks} chunks</span>
            </li>
          ))}
        </ul>
        {files?.length > 0 && (
          <button
            className="btn-danger"
            onClick={deleteAll}
            disabled={!!notesAction}
          >
            {notesAction === "deleting" && <Spinner />}
            {notesAction === "deleting" ? "Deleting..." : "Delete all my notes"}
          </button>
        )}
      </section>

      <section className="chat">
        <div className="messages">
          {messages?.map((m, i) => (
            <p key={i} className={`msg ${m.role}`}>
              <b>{m.role === "user" ? "You" : "Assistant"}</b>
              {m.content || (
                <span className="thinking">
                  <Spinner /> Searching your notes...
                </span>
              )}
            </p>
          ))}
        </div>
        <div className="composer">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && send()}
            placeholder={
              files?.length ? "Ask about your notes..." : "Upload a note first"
            }
            rows="5"
          />
          <div className="actions">
            {busy && (
              <button
                className="btn-secondary"
                onClick={() => stopRef.current?.abort()}
              >
                Stop
              </button>
            )}
            <button className="btn" onClick={send} disabled={busy}>
              {busy && <Spinner />}
              {busy ? "Answering..." : "Send"}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

export default App;
