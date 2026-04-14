"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Upload,
  Link,
  ArrowRight,
  X,
  RefreshCw,
  Eye,
  EyeOff,
  Sparkles,
  Globe,
  Target,
  Zap,
  CheckCircle2,
  Loader2,
  AlertCircle,
  XCircle,
  Clock,
} from "lucide-react";

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */
interface Modification {
  section: string;
  original: string;
  modified: string;
  reasoning: string;
  cro_principle: string;
}

interface MatchScore {
  before: number;
  after: number;
  label: string;
}

interface AnalysisData {
  [key: string]: string | string[];
}

interface PersonalizationResult {
  ad_analysis: AnalysisData;
  page_analysis: AnalysisData;
  modifications: Modification[];
  match_score: MatchScore;
  enhanced_preview_html: string;
}

/* ------------------------------------------------------------------ */
/*  Constants                                                          */
/* ------------------------------------------------------------------ */
const AGENT_STEPS = [
  { id: "fetch", label: "Fetching landing page context", icon: Globe },
  { id: "ad", label: "Analyzing ad creative", icon: Target },
  { id: "cro", label: "Applying CRO principles", icon: Zap },
  { id: "gen", label: "Generating personalization", icon: Sparkles },
];

/** Maximum time (ms) before we abort the request */
const TIMEOUT_MS = 90_000;
/** How often the progress bar ticks (ms) */
const TICK_MS = 200;

type Step = "input" | "processing" | "output";
type Tab = "modifications" | "analysis" | "preview";

/* ------------------------------------------------------------------ */
/*  Component                                                          */
/* ------------------------------------------------------------------ */
export default function TroopodEngine() {
  const [step, setStep] = useState<Step>("input");
  const [adImage, setAdImage] = useState<string | null>(null);
  const [adUrl, setAdUrl] = useState("");
  const [adDescription, setAdDescription] = useState("");
  const [pageUrl, setPageUrl] = useState("");
  const [agentStep, setAgentStep] = useState(-1);
  const [results, setResults] = useState<PersonalizationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>("modifications");
  const [showPreview, setShowPreview] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  /* ---- progress state ---- */
  const [progress, setProgress] = useState(0); // 0-100
  const [elapsed, setElapsed] = useState(0); // seconds
  const abortRef = useRef<AbortController | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startTimeRef = useRef(0);

  /** Clean up any running timers */
  const clearTimers = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  /** Cancel the in-flight request */
  const cancelPipeline = useCallback(() => {
    abortRef.current?.abort();
    clearTimers();
    setError("Request cancelled.");
    setStep("input");
    setProgress(0);
    setElapsed(0);
    setAgentStep(-1);
  }, [clearTimers]);

  /* clean up on unmount */
  useEffect(() => clearTimers, [clearTimers]);

  const handleImageUpload = useCallback((file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      setAdImage(e.target?.result as string);
    };
    reader.readAsDataURL(file);
  }, []);

  const hasAdInput = adImage || adUrl || adDescription;

  /* ---------------------------------------------------------------- */
  /*  Pipeline                                                         */
  /* ---------------------------------------------------------------- */
  const runPipeline = async () => {
    if (!pageUrl || !hasAdInput) return;

    // Reset state
    setStep("processing");
    setError(null);
    setAgentStep(0);
    setProgress(0);
    setElapsed(0);

    // Abort controller with timeout
    const controller = new AbortController();
    abortRef.current = controller;
    const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);

    // Start a progress ticker — fills to ~92% over TIMEOUT_MS then stalls
    startTimeRef.current = Date.now();
    timerRef.current = setInterval(() => {
      const dt = Date.now() - startTimeRef.current;
      const elapsedSec = Math.floor(dt / 1000);
      setElapsed(elapsedSec);

      // Ease-out curve: fast at first, slows near 92%
      const raw = dt / TIMEOUT_MS; // 0 → 1
      const eased = 1 - Math.pow(1 - raw, 3); // cubic ease-out
      const pct = Math.min(eased * 92, 92);
      setProgress(pct);

      // Advance agent steps based on progress
      if (pct < 20) setAgentStep(0);
      else if (pct < 45) setAgentStep(1);
      else if (pct < 70) setAgentStep(2);
      else setAgentStep(3);
    }, TICK_MS);

    try {
      const response = await fetch("/api/personalize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          adUrl: adUrl || undefined,
          adDescription:
            adDescription ||
            (adImage ? "An uploaded ad creative image was provided" : undefined),
          pageUrl,
        }),
      });

      clearTimeout(timeoutId);
      clearTimers();

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || `API error: ${response.status}`);
      }

      // Snap progress to 100% briefly
      setProgress(100);
      setAgentStep(AGENT_STEPS.length);
      await new Promise((r) => setTimeout(r, 500));

      setResults(data);
      setStep("output");
    } catch (err: unknown) {
      clearTimeout(timeoutId);
      clearTimers();

      if (err instanceof DOMException && err.name === "AbortError") {
        setError(
          "⏱ Request timed out after 2 minutes. The model took too long to respond — please try again."
        );
      } else {
        const message =
          err instanceof Error
            ? err.message
            : "User Cancelled the request.";
        setError(message);
      }
      setStep("input");
      setProgress(0);
      setElapsed(0);
      setAgentStep(-1);
    }
  };

  const resetAll = () => {
    setStep("input");
    setResults(null);
    setAdImage(null);
    setAdUrl("");
    setAdDescription("");
    setPageUrl("");
    setError(null);
    setActiveTab("modifications");
    setShowPreview(false);
    setProgress(0);
    setElapsed(0);
    setAgentStep(-1);
  };

  /** Format seconds as m:ss */
  const fmtTime = (s: number) => {
    const m = Math.floor(s / 60);
    const ss = String(s % 60).padStart(2, "0");
    return `${m}:${ss}`;
  };

  return (
    <div className="troopod-engine">
      <AnimatePresence mode="wait">
        {/* ========================= INPUT STEP ========================= */}
        {step === "input" && (
          <motion.div
            key="input"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            transition={{ duration: 0.4 }}
            className="input-step"
          >
            <div className="input-header">
              <div className="header-badge">
                <Sparkles size={14} />
                <span>AI-Powered</span>
              </div>
              <h1 className="main-title">Ad → Page Personalization</h1>
              <p className="main-subtitle">
                Input an ad creative + landing page URL to get a CRO-enhanced,
                personalized version of your page powered by{" "}
                <strong>Llama 3.1</strong>.
              </p>
            </div>

            <div className="input-sections">
              {/* Ad Creative Section */}
              <div className="input-card">
                <div className="card-label">
                  <Target size={15} />
                  <span>Ad Creative</span>
                </div>

                {/* Image Upload */}
                <div
                  className={`upload-zone ${isDragOver ? "drag-over" : ""} ${adImage ? "has-image" : ""
                    }`}
                  onClick={() => fileRef.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragOver(true);
                  }}
                  onDragLeave={() => setIsDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragOver(false);
                    handleImageUpload(e.dataTransfer.files[0]);
                  }}
                >
                  {adImage ? (
                    <div className="preview-container">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={adImage} alt="Ad preview" className="preview-img" />
                      <button
                        className="remove-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          setAdImage(null);
                        }}
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ) : (
                    <div className="upload-placeholder">
                      <Upload size={24} className="upload-icon" />
                      <p className="upload-text">
                        Drop image here or click to upload
                      </p>
                      <p className="upload-hint">PNG, JPG, GIF</p>
                    </div>
                  )}
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*"
                    style={{ display: "none" }}
                    onChange={(e) => handleImageUpload(e.target.files?.[0])}
                  />
                </div>

                <div className="divider-row">
                  <div className="divider-line" />
                  <span className="divider-text">or</span>
                  <div className="divider-line" />
                </div>

                {/* Ad URL */}
                <div className="input-group">
                  <Link size={15} className="input-icon" />
                  <input
                    type="url"
                    placeholder="Ad image or creative URL"
                    value={adUrl}
                    onChange={(e) => setAdUrl(e.target.value)}
                    className="text-input"
                  />
                </div>

                <div className="divider-row">
                  <div className="divider-line" />
                  <span className="divider-text">or describe it</span>
                  <div className="divider-line" />
                </div>

                {/* Ad Description */}
                <textarea
                  placeholder="Describe the ad creative (e.g., 'A Facebook ad promoting 50% off annual plans with headline: Scale Your Business Today')"
                  value={adDescription}
                  onChange={(e) => setAdDescription(e.target.value)}
                  className="text-area"
                  rows={3}
                />
              </div>

              {/* Landing Page Section */}
              <div className="input-card">
                <div className="card-label">
                  <Globe size={15} />
                  <span>Landing Page URL</span>
                </div>
                <div className="input-group">
                  <Link size={15} className="input-icon" />
                  <input
                    type="url"
                    placeholder="https://yoursite.com/landing"
                    value={pageUrl}
                    onChange={(e) => setPageUrl(e.target.value)}
                    className="text-input"
                  />
                </div>
              </div>

              {/* Error */}
              <AnimatePresence>
                {error && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    className="error-banner"
                  >
                    <AlertCircle size={16} />
                    <span>{error}</span>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Submit */}
              <motion.button
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
                onClick={runPipeline}
                disabled={!pageUrl || !hasAdInput}
                className="submit-btn"
              >
                <span>Personalize Page</span>
                <ArrowRight size={18} />
              </motion.button>
            </div>
          </motion.div>
        )}

        {/* ====================== PROCESSING STEP ====================== */}
        {step === "processing" && (
          <motion.div
            key="processing"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            transition={{ duration: 0.4 }}
            className="processing-step"
          >
            <div className="processing-header">
              <Loader2 size={20} className="spin-icon" />
              <h2>Running Personalization Pipeline</h2>
              <p>Powered by Llama 3.1 on NVIDIA NIM</p>
            </div>

            {/* ---- PROGRESS BAR ---- */}
            <div className="progress-wrapper">
              <div className="progress-bar-track">
                <motion.div
                  className="progress-bar-fill"
                  initial={{ width: "0%" }}
                  animate={{ width: `${progress}%` }}
                  transition={{ duration: 0.3, ease: "easeOut" }}
                />
              </div>
              <div className="progress-meta">
                <span className="progress-pct">
                  {Math.round(progress)}%
                </span>
                <span className="progress-timer">
                  <Clock size={12} />
                  {fmtTime(elapsed)} / {fmtTime(TIMEOUT_MS / 1000)}
                </span>
              </div>
            </div>

            {/* ---- AGENT STEPS ---- */}
            <div className="agent-steps">
              {AGENT_STEPS.map((s, i) => {
                const Icon = s.icon;
                const isActive = i === agentStep;
                const isDone = i < agentStep;
                return (
                  <motion.div
                    key={s.id}
                    initial={{ opacity: 0, x: -20 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: i * 0.1 }}
                    className={`agent-step ${isActive ? "active" : isDone ? "done" : "pending"
                      }`}
                  >
                    <div className="step-icon-wrap">
                      {isDone ? (
                        <CheckCircle2 size={18} />
                      ) : (
                        <Icon size={18} />
                      )}
                    </div>
                    <span className="step-label">{s.label}</span>
                    {isActive && (
                      <div className="pulse-dots">
                        <span className="dot" style={{ animationDelay: "0s" }} />
                        <span
                          className="dot"
                          style={{ animationDelay: "0.2s" }}
                        />
                        <span
                          className="dot"
                          style={{ animationDelay: "0.4s" }}
                        />
                      </div>
                    )}
                  </motion.div>
                );
              })}
            </div>

            {/* ---- CANCEL BUTTON ---- */}
            <div className="cancel-row">
              <button className="cancel-btn" onClick={cancelPipeline}>
                <XCircle size={15} />
                <span>Cancel</span>
              </button>
              <p className="timeout-hint">
                Auto-cancels after 60 s if no response
              </p>
            </div>
          </motion.div>
        )}

        {/* ======================== OUTPUT STEP ========================= */}
        {step === "output" && results && (
          <motion.div
            key="output"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            transition={{ duration: 0.4 }}
            className="output-step"
          >
            {/* Header */}
            <div className="output-header">
              <div>
                <p className="output-subtitle">
                  Page personalized for{" "}
                  <strong>{pageUrl}</strong>
                </p>
              </div>
              <button className="new-btn" onClick={resetAll}>
                <RefreshCw size={14} />
                <span>New</span>
              </button>
            </div>

            {/* Score Cards */}
            {results.match_score && (
              <div className="score-grid">
                <motion.div
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ delay: 0.1 }}
                  className="score-card before"
                >
                  <p className="score-label">CRO Est. Before</p>
                  <p className="score-value">{results.match_score.before}%</p>
                </motion.div>
                <motion.div
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ delay: 0.2 }}
                  className="score-card after"
                >
                  <p className="score-label">CRO Est. After</p>
                  <p className="score-value">{results.match_score.after}%</p>
                </motion.div>
                <motion.div
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ delay: 0.3 }}
                  className="score-card changes"
                >
                  <p className="score-label">Changes</p>
                  <p className="score-value">
                    {results.modifications?.length || 0}
                  </p>
                </motion.div>
              </div>
            )}

            {/* Tabs */}
            <div className="tab-bar">
              {(["modifications", "analysis", "preview"] as Tab[]).map((t) => (
                <button
                  key={t}
                  onClick={() => setActiveTab(t)}
                  className={`tab-btn ${activeTab === t ? "active" : ""}`}
                >
                  {t.charAt(0).toUpperCase() + t.slice(1)}
                </button>
              ))}
            </div>

            {/* Tab Content */}
            <AnimatePresence mode="wait">
              {/* Modifications Tab */}
              {activeTab === "modifications" && results.modifications && (
                <motion.div
                  key="mods"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="modifications-list"
                >
                  {results.modifications.map((mod, i) => (
                    <motion.div
                      key={i}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: i * 0.08 }}
                      className="mod-card"
                    >
                      <div className="mod-header">
                        <h3 className="mod-section">{mod.section}</h3>
                        <span className="mod-badge">{mod.cro_principle}</span>
                      </div>
                      <div className="mod-comparison">
                        <div className="mod-before">
                          <p className="comp-label">Before</p>
                          <p className="comp-text">{mod.original}</p>
                        </div>
                        <div className="mod-after">
                          <p className="comp-label">After</p>
                          <p className="comp-text">{mod.modified}</p>
                        </div>
                      </div>
                      <p className="mod-reasoning">{mod.reasoning}</p>
                    </motion.div>
                  ))}
                </motion.div>
              )}

              {/* Analysis Tab */}
              {activeTab === "analysis" && (
                <motion.div
                  key="analysis"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="analysis-grid"
                >
                  {[
                    { title: "Ad Creative", data: results.ad_analysis },
                    { title: "Landing Page", data: results.page_analysis },
                  ].map(({ title, data }) => (
                    <div key={title} className="analysis-card">
                      <h3 className="analysis-title">{title}</h3>
                      <div className="analysis-fields">
                        {Object.entries(data || {}).map(([k, v]) => (
                          <div key={k} className="analysis-field">
                            <p className="field-key">
                              {k.replace(/_/g, " ")}
                            </p>
                            <p className="field-value">
                              {Array.isArray(v) ? v.join(", ") : String(v)}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </motion.div>
              )}

              {/* Preview Tab */}
              {activeTab === "preview" && results.enhanced_preview_html && (
                <motion.div
                  key="preview"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="preview-section"
                >
                  <div className="preview-controls">
                    <p className="preview-note">
                      Live page with your modifications applied — only the changed sections are different
                    </p>
                    <button
                      className="preview-toggle"
                      onClick={() => setShowPreview(!showPreview)}
                    >
                      {showPreview ? (
                        <>
                          <EyeOff size={14} /> Hide
                        </>
                      ) : (
                        <>
                          <Eye size={14} /> Show
                        </>
                      )}
                    </button>
                  </div>

                  <AnimatePresence>
                    {showPreview ? (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        exit={{ opacity: 0, height: 0 }}
                        className="browser-chrome"
                      >
                        <div className="browser-bar">
                          <div className="traffic-dot red" />
                          <div className="traffic-dot yellow" />
                          <div className="traffic-dot green" />
                          <span className="browser-url">
                            {pageUrl} — personalized
                          </span>
                        </div>
                        <iframe
                          srcDoc={results.enhanced_preview_html}
                          className="preview-iframe"
                          title="Personalized page preview"
                          sandbox="allow-scripts allow-same-origin"
                        />
                      </motion.div>
                    ) : (
                      <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        className="preview-placeholder"
                      >
                        <Eye size={32} className="placeholder-icon" />
                        <p>Click &quot;Show&quot; to render the personalized landing page</p>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
