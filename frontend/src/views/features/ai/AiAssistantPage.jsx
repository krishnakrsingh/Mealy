import React, { useEffect, useRef, useState } from "react";
import SectionTabs from "../../../components/ui/SectionTabs";
import { HUB_TABS } from "../../../config/hubTabs";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import {
  IconLoader2,
  IconMessages,
  IconRefresh,
  IconRobot,
  IconShieldCheck,
  IconShieldExclamation,
  IconTrash,
} from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAiTranslation } from "../../../i18n/features/ai";
import {
  askAi,
  deleteAiConversation,
  errorMessage,
  useAiConversations,
  useAiMessages,
  useAiStatus,
} from "./api";
import { Card, EmptyState, ErrorState, LoadingState, StatusBadge } from "./ui";

/** The quick questions offered on the screen. */
const SUGGESTIONS = [
  "What was the revenue today?",
  "Which items are running low?",
  "How many guests did we serve today?",
  "Show me the top selling items",
];

export default function AiAssistantPage() {
  const { t } = useAiTranslation();
  const [question, setQuestion] = useState("");
  const [conversationId, setConversationId] = useState(null);
  const [answer, setAnswer] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);
  const bottomRef = useRef(null);

  const { data: status } = useAiStatus();
  const { conversations, mutate: mutateConversations } = useAiConversations();
  const { messages, mutate: mutateMessages } = useAiMessages(conversationId);

  useEffect(() => {
    if (bottomRef.current && typeof bottomRef.current.scrollIntoView === "function") {
      bottomRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, answer]);

  const ask = async (text) => {
    const value = String(text || "").trim();
    if (!value) return;

    setQuestion(value);
    setIsLoading(true);
    setError(null);

    try {
      const response = await askAi({
        question: value,
        conversation_id: conversationId || undefined,
      });
      const data = response.data;
      setAnswer(data);
      setConversationId(data.conversationId || null);
      await Promise.all([mutateConversations(), mutateMessages()]);
    } catch (requestError) {
      const message = errorMessage(requestError, t("ai.assistant.error"));
      setError(message);
      toast.error(message);
    } finally {
      setIsLoading(false);
    }
  };

  const startNew = () => {
    setConversationId(null);
    setAnswer(null);
    setError(null);
    setQuestion("");
  };

  const remove = async (id) => {
    try {
      await deleteAiConversation(id);
      if (id === conversationId) startNew();
      await mutateConversations();
    } catch (requestError) {
      toast.error(errorMessage(requestError, t("ai.common.error")));
    }
  };

  const notConfigured = status && !status.configured;
  const disabled = status && !status.enabled;

  return (
    <Page className="px-8 py-6">
      <SectionTabs tabs={HUB_TABS.ai} />
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-mealy-text">{t("ai.assistant.title")}</h3>
          <p className="mt-1 text-sm text-mealy-gray">{t("ai.assistant.subtitle")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {status && (
            <span className="rounded-full bg-mealy-bg-gray px-3 py-1 text-xs font-semibold text-mealy-text">
              {status.enabled ? t("ai.usage.enabledYes") : t("ai.usage.enabledNo")}
            </span>
          )}
          <button
            type="button"
            onClick={startNew}
            className="flex items-center gap-2 rounded-lg border border-mealy-border-green bg-mealy-bg-gray px-3 py-2 text-sm font-semibold text-mealy-text"
          >
            <IconMessages size={16} stroke={iconStroke} />
            {t("ai.assistant.newConversation")}
          </button>
        </div>
      </div>

      {notConfigured && (
        <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
          {t("ai.assistant.notConfigured")}
        </p>
      )}
      {disabled && (
        <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
          {t("ai.assistant.disabled")}
        </p>
      )}

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <Card title={t("ai.assistant.title")}>
            <div className="space-y-4">
              {messages.length === 0 && !answer && (
                <EmptyState message={t("ai.assistant.empty")} />
              )}

              {messages.map((message) => (
                <div
                  key={message.id}
                  className={`rounded-xl border px-4 py-3 text-sm ${
                    message.role === "user"
                      ? "border-mealy-border-green bg-mealy-bg-gray/40 text-foreground"
                      : "border-mealy-border-green bg-background text-mealy-text"
                  }`}
                >
                  <p className="whitespace-pre-wrap">{message.content}</p>
                  {message.role === "assistant" && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {message.is_verified ? (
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
                      {(message.citations || []).map((citation) => (
                        <StatusBadge key={`${message.id}-${citation.tool}`} value={citation.tool} />
                      ))}
                    </div>
                  )}
                </div>
              ))}

              {answer && !messages.length && (
                <div className="rounded-xl border border-mealy-border-green bg-background px-4 py-3 text-sm text-mealy-text">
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
                    {(answer.toolsUsed || []).map((citation) => (
                      <StatusBadge key={citation.tool} value={citation.tool} />
                    ))}
                  </div>
                </div>
              )}

              {isLoading && <LoadingState label={t("ai.assistant.thinking")} />}
              {error && <ErrorState message={error} />}

              <div ref={bottomRef} />

              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  ask(question);
                }}
                className="flex items-center gap-2"
              >
                <input
                  className="input input-bordered input-sm w-full bg-transparent"
                  placeholder={t("ai.assistant.placeholder")}
                  value={question}
                  onChange={(event) => setQuestion(event.target.value)}
                />
                <button
                  type="submit"
                  disabled={isLoading || !question.trim()}
                  className="inline-flex items-center gap-2 rounded-lg bg-mealy-green px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
                >
                  {isLoading ? (
                    <IconLoader2 className="animate-spin" size={16} stroke={iconStroke} />
                  ) : (
                    <IconRobot size={16} stroke={iconStroke} />
                  )}
                  {t("ai.assistant.ask")}
                </button>
              </form>

              <div className="flex flex-wrap gap-2">
                {SUGGESTIONS.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => ask(suggestion)}
                    className="rounded-full border border-mealy-border-green px-3 py-1 text-xs text-mealy-text"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          </Card>
        </div>

        <Card title={t("ai.assistant.conversations")}>
          {!conversations.length ? (
            <p className="py-6 text-center text-sm text-mealy-text">
              {t("ai.assistant.noConversations")}
            </p>
          ) : (
            <ul className="space-y-2">
              {conversations.map((conversation) => (
                <li
                  key={conversation.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-mealy-border-green px-3 py-2"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setConversationId(conversation.id);
                      setAnswer(null);
                      setError(null);
                    }}
                    className="flex-1 truncate text-left text-sm text-mealy-text"
                  >
                    {conversation.title || `#${conversation.id}`}
                  </button>
                  <button
                    type="button"
                    onClick={() => remove(conversation.id)}
                    title={t("ai.assistant.deleteConversation")}
                    className="rounded-md border border-red-200 p-1 text-red-600"
                  >
                    <IconTrash size={14} stroke={iconStroke} />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <button
            type="button"
            onClick={() => mutateConversations()}
            className="mt-4 flex items-center gap-2 rounded-lg border border-mealy-border-green bg-mealy-bg-gray px-3 py-2 text-sm font-semibold text-mealy-text"
          >
            <IconRefresh size={16} stroke={iconStroke} />
            {t("ai.common.refresh")}
          </button>
        </Card>
      </div>
    </Page>
  );
}
