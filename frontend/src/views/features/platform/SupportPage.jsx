import React, { useState } from "react";
import Page from "../../../components/Page";
import { IconMessageCircle } from "@tabler/icons-react";
import toast from "react-hot-toast";
import { usePlatformTranslation } from "../../../i18n/features/platform";
import {
  createConversation,
  markConversationRead,
  postMessage,
  useConversation,
  useConversations,
} from "./api";
import { EmptyState, ErrorState, LoadingState } from "./StateBlocks";

/**
 * The in-app support desk.
 *
 * It replaces the "Contact support" link-out: the tenant talks to the
 * platform support team here, and the answer is in the same thread.
 */
export default function SupportPage() {
  const { t } = usePlatformTranslation();
  const { data: conversations, error, isLoading, mutate } = useConversations();
  const [selected, setSelected] = useState(null);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);

  const { data: conversation, mutate: mutateConversation } = useConversation(selected);

  const open = async () => {
    if (!subject.trim() || !body.trim()) {
      toast.error(t("support.subject"));
      return;
    }
    setBusy(true);
    try {
      const result = await createConversation({ subject, body });
      setSubject("");
      setBody("");
      setSelected(result?.data?.id || null);
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("common.somethingWentWrong"));
    } finally {
      setBusy(false);
    }
  };

  const select = async (id) => {
    setSelected(id);
    try {
      await markConversationRead(id);
    } catch (error) {
      console.error(error);
    }
  };

  const reply = async () => {
    if (!body.trim()) return;
    setBusy(true);
    try {
      await postMessage(selected, { body });
      setBody("");
      await mutateConversation();
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("common.somethingWentWrong"));
    } finally {
      setBusy(false);
    }
  };

  if (isLoading) {
    return (
      <Page className="px-8 py-6">
        <LoadingState label={t("common.loading")} />
      </Page>
    );
  }

  if (error) {
    return (
      <Page className="px-8 py-6">
        <ErrorState message={t("common.error")} onRetry={mutate} />
      </Page>
    );
  }

  return (
    <Page className="px-8 py-6">
      <h3 className="text-3xl font-light text-restro-text">{t("support.title")}</h3>
      <p className="mt-1 text-sm text-restro-gray">{t("support.subtitle")}</p>

      <div className="mt-6 grid gap-6 lg:grid-cols-[320px_1fr]">
        <div>
          <h4 className="text-lg font-medium text-restro-text">{t("support.newConversation")}</h4>
          <input
            type="text"
            value={subject}
            onChange={(event) => setSubject(event.target.value)}
            placeholder={t("support.subject")}
            className="mt-3 w-full rounded-lg border border-restro-border-green bg-transparent px-3 py-2 text-sm text-restro-text"
          />
          <textarea
            rows={5}
            value={body}
            onChange={(event) => setBody(event.target.value)}
            placeholder={t("support.message")}
            className="mt-2 w-full rounded-lg border border-restro-border-green bg-transparent px-3 py-2 text-sm text-restro-text"
          />
          <button
            type="button"
            onClick={open}
            disabled={busy}
            className="mt-2 rounded-lg bg-restro-green px-4 py-2 text-sm font-medium text-white transition hover:bg-restro-green-button-hover disabled:opacity-60"
          >
            {t("support.send")}
          </button>

          <div className="mt-8">
            <h4 className="text-lg font-medium text-restro-text">{t("support.title")}</h4>
            {!conversations.length ? (
              <EmptyState message={t("support.empty")} icon={IconMessageCircle} />
            ) : (
              <ul className="mt-3 space-y-2">
                {conversations.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => select(item.id)}
                      className={`w-full rounded-xl border px-4 py-3 text-left transition ${
                        selected === item.id
                          ? "border-restro-green"
                          : "border-restro-border-green hover:bg-restro-button-hover"
                      }`}
                    >
                      <span className="block text-sm text-restro-text">{item.subject}</span>
                      <span className="mt-1 block text-xs text-restro-gray">
                        {item.status}
                        {item.unread_count ? ` · ${item.unread_count} ${t("support.unread")}` : ""}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-restro-border-green p-5">
          {!conversation ? (
            <EmptyState message={t("support.empty")} icon={IconMessageCircle} />
          ) : (
            <>
              <h4 className="text-lg font-medium text-restro-text">
                {conversation.conversation.subject}
              </h4>
              <ul className="mt-4 space-y-3">
                {(conversation.messages || []).map((message) => (
                  <li
                    key={message.id}
                    className={`max-w-[85%] rounded-xl px-4 py-3 text-sm ${
                      message.sender_type === "support"
                        ? "bg-restro-card-bg text-restro-text"
                        : "ml-auto bg-restro-green text-white"
                    }`}
                  >
                    <p className="whitespace-pre-line">{message.body}</p>
                    <p className="mt-1 text-[10px] opacity-70">{message.sender_type}</p>
                  </li>
                ))}
              </ul>

              <div className="mt-5 flex items-end gap-2">
                <textarea
                  rows={2}
                  value={body}
                  onChange={(event) => setBody(event.target.value)}
                  placeholder={t("support.reply")}
                  className="flex-1 rounded-lg border border-restro-border-green bg-transparent px-3 py-2 text-sm text-restro-text"
                />
                <button
                  type="button"
                  onClick={reply}
                  disabled={busy}
                  className="rounded-lg bg-restro-green px-4 py-2 text-sm font-medium text-white transition hover:bg-restro-green-button-hover disabled:opacity-60"
                >
                  {t("support.reply")}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </Page>
  );
}
