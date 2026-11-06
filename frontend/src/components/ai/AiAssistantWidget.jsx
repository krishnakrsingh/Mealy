import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import {
  IconLoader2,
  IconRobot,
  IconSend,
  IconShieldCheck,
  IconShieldExclamation,
  IconX,
} from "@tabler/icons-react";
import { iconStroke } from "../../config/config";
import { useAiTranslation } from "../../i18n/features/ai";
import { askAi, errorMessage, useAiStatus } from "../../views/features/ai/api";

/**
 * The floating assistant widget.
 *
 * It sits on every screen of the dashboard and answers a question without
 * leaving the page. The figures it shows were checked against the business
 * data by the backend — an untraceable figure never reaches the screen.
 */
export default function AiAssistantWidget() {
  const { t } = useAiTranslation();
  const navigate = useNavigate();
  const [isOpen, setIsOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);
  const { data: status } = useAiStatus();
  const bottomRef = useRef(null);

  useEffect(() => {
    if (bottomRef.current && typeof bottomRef.current.scrollIntoView === "function") {
      bottomRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [answer]);

  const ask = async (event) => {
    event?.preventDefault?.();
    const text = question.trim();
    if (!text) return;

    setIsLoading(true);
    setError(null);

    try {
      const response = await askAi({ question: text });
      setAnswer(response.data);
      setQuestion("");
    } catch (requestError) {
      const message = errorMessage(requestError, t("ai.assistant.error"));
      setError(message);
      toast.error(message);
    } finally {
      setIsLoading(false);
    }
  };

  const disabled = status && (!status.configured || !status.enabled);

  return (
    <div className="pointer-events-none fixed bottom-6 right-6 z-40 flex flex-col items-end gap-3">
      {isOpen && (
        <div className="pointer-events-auto flex w-[22rem] max-w-[90vw] flex-col overflow-hidden rounded-2xl border border-restro-border-green bg-background shadow-xl">
          <header className="flex items-center justify-between gap-2 border-b border-restro-border-green bg-restro-bg-gray/40 px-4 py-3">
            <span className="flex items-center gap-2 text-sm font-bold text-foreground">
              <IconRobot size={18} stroke={iconStroke} className="text-restro-green" />
              {t("ai.assistant.title")}
            </span>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              title={t("ai.assistant.closeAssistant")}
              className="rounded-md p-1 text-restro-text"
            >
              <IconX size={16} stroke={iconStroke} />
            </button>
          </header>

          <div className="max-h-72 min-h-[8rem] space-y-3 overflow-y-auto px-4 py-3">
            {disabled && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                {status && !status.configured
                  ? t("ai.assistant.notConfigured")
                  : t("ai.assistant.disabled")}
              </p>
            )}

            {!answer && !error && !disabled && (
              <p className="text-xs text-restro-text">{t("ai.assistant.empty")}</p>
            )}

            {answer && (
              <div className="rounded-lg border border-restro-border-green bg-restro-bg-gray/30 px-3 py-2 text-sm text-restro-text">
                <p className="whitespace-pre-wrap">{answer.answer}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {answer.verified ? (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-emerald-700">
                      <IconShieldCheck size={12} stroke={iconStroke} />
                      {t("ai.assistant.verified")}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-amber-700">
                      <IconShieldExclamation size={12} stroke={iconStroke} />
                      {t("ai.assistant.unverified")}
                    </span>
                  )}
                </div>
              </div>
            )}

            {error && (
              <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {error}
              </p>
            )}

            <div ref={bottomRef} />
          </div>

          <form onSubmit={ask} className="flex items-center gap-2 border-t border-restro-border-green px-3 py-2">
            <input
              className="input input-bordered input-sm w-full bg-transparent"
              placeholder={t("ai.assistant.placeholder")}
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
            />
            <button
              type="submit"
              disabled={isLoading || !question.trim()}
              className="rounded-lg bg-restro-green p-2 text-white disabled:opacity-50"
            >
              {isLoading ? (
                <IconLoader2 className="animate-spin" size={16} stroke={iconStroke} />
              ) : (
                <IconSend size={16} stroke={iconStroke} />
              )}
            </button>
          </form>
        </div>
      )}

      <div className="pointer-events-auto flex items-center gap-2">
        <button
          type="button"
          onClick={() => navigate("/dashboard/ai/assistant")}
          className="hidden rounded-lg border border-restro-border-green bg-background px-3 py-2 text-xs font-semibold text-restro-text shadow-sm sm:inline-flex"
        >
          {t("ai.assistant.openFull")}
        </button>
        <button
          type="button"
          onClick={() => setIsOpen((current) => !current)}
          title={isOpen ? t("ai.assistant.closeAssistant") : t("ai.assistant.openAssistant")}
          className="flex h-12 w-12 items-center justify-center rounded-full bg-restro-green text-white shadow-lg"
        >
          <IconRobot size={22} stroke={iconStroke} />
        </button>
      </div>
    </div>
  );
}
