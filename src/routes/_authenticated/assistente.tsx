import { createFileRoute } from "@tanstack/react-router";
import {
  ArrowUp,
  Check,
  Clipboard,
  Compass,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { errorMessage } from "@/components/ai-ui";
import { Button } from "@/components/ui/button";
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import { Message, MessageContent, MessageResponse } from "@/components/ai-elements/message";
import {
  PromptInput,
  PromptInputTextarea,
  PromptInputFooter,
  PromptInputSubmit,
} from "@/components/ai-elements/prompt-input";
import { supabase } from "@/integrations/supabase/client";
import { assistantReply } from "@/lib/ai.functions";
import { pageHead } from "@/lib/seo";

export const Route = createFileRoute("/_authenticated/assistente")({
  head: () =>
    pageHead("Assistente Renda IA", "Tire dúvidas e receba direção prática para avançar."),
  component: AssistantPage,
});

const SUGGESTIONS = [
  "Quero começar no marketing digital do zero. Monte um plano para mim.",
  "Analise minha ideia de negócio e diga como posso melhorar.",
  "Crie um roteiro de Reels de até 30 segundos para vender meu produto.",
  "Monte uma oferta completa para meu produto, incluindo promessa, benefícios e CTA.",
  "Me ajude a conseguir minha primeira venda sem prometer resultado garantido.",
  "Crie uma estratégia de conteúdo para Instagram, TikTok e Pinterest.",
  "Como posso usar IA para ganhar produtividade no meu negócio?",
  "Tenho uma dúvida sobre marketing digital. Explique de forma simples.",
];

type Msg = { id: string; role: string; content: string };
type Conversation = { id: string; title: string; updated_at: string };
function AssistantPage() {
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [convId, setConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const openRequestRef = useRef(0);
  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body || active === textareaRef.current) {
      textareaRef.current?.focus({ preventScroll: true });
    }
  }, [busy, convId]);

  useEffect(() => {
    let cancelled = false;

    const loadConversations = async () => {
      const { data, error } = await supabase
        .from("ai_conversations")
        .select("id,title,updated_at")
        .order("updated_at", { ascending: false })
        .limit(20);

      if (!cancelled) {
        if (error) toast.error("Não foi possível carregar suas conversas.");
        else setConvs(data ?? []);
      }
    };

    void loadConversations();

    return () => {
      cancelled = true;
    };
  }, []);

  async function open(id: string) {
    if (busy) return;
    const requestId = ++openRequestRef.current;
    setHistoryLoading(true);
    const { data, error } = await supabase
      .from("ai_messages")
      .select("id,role,content")
      .eq("conversation_id", id)
      .order("created_at");
    if (requestId !== openRequestRef.current) return;
    setHistoryLoading(false);
    if (error) {
      toast.error("Não foi possível abrir esta conversa.");
      return;
    }
    setConvId(id);
    setMessages(data ?? []);
    setInput("");
    textareaRef.current?.focus({ preventScroll: true });
  }

  function newConversation() {
    if (busy) return;
    openRequestRef.current += 1;
    setHistoryLoading(false);
    setConvId(null);
    setMessages([]);
    setInput("");
    textareaRef.current?.focus({ preventScroll: true });
  }

  async function copyMessage(id: string, content: string) {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1500);
    } catch {
      toast.error("Não foi possível copiar a resposta.");
    }
  }

  async function regenerate() {
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    if (!lastUser || busy || historyLoading) return;
    setMessages((current) => {
      const index = current.map((m) => m.id).lastIndexOf(lastUser.id);
      return current.slice(0, index + 1);
    });
    await send(lastUser.content);
  }

  async function send(text: string) {
    const msg = text.trim();
    if (!msg || busy || historyLoading) return;
    openRequestRef.current += 1;
    setInput("");
    setMessages((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        role: "user",
        content: msg,
      },
    ]);
    setBusy(true);
    textareaRef.current?.focus({ preventScroll: true });
    try {
      const result = await assistantReply({
        data: { conversationId: convId, message: msg, attachments: [] },
      });

      setConvId(result.conversationId);
      setMessages((current) => [
        ...current,
        { id: crypto.randomUUID(), role: "assistant", content: result.answer },
      ]);

      setConvs((current) => {
        const existing = current.find((item) => item.id === result.conversationId);
        if (existing) {
          return current.map((item) =>
            item.id === result.conversationId
              ? { ...item, updated_at: new Date().toISOString() }
              : item,
          );
        }
        return [
          {
            id: result.conversationId,
            title: msg.slice(0, 60),
            updated_at: new Date().toISOString(),
          },
          ...current,
        ].slice(0, 20);
      });
    } catch (error) {
      setInput(msg);
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-w-0 gap-5 lg:grid-cols-[200px_minmax(0,1fr)]">
      <aside className="min-w-0 space-y-3" aria-label="Conversas">
        <Button
          variant="outline"
          className="w-full justify-start gap-2"
          onClick={newConversation}
          disabled={busy}
        >
          <Plus className="size-4" /> Nova conversa
        </Button>
        {convs.length > 0 ? (
          <>
            <p className="text-xs font-medium text-muted-foreground">Conversas recentes</p>
            <ul className="flex max-w-full gap-2 overflow-x-auto pb-1 lg:block lg:space-y-1">
              {convs.map((conversation) => (
                <li key={conversation.id} className="min-w-0 shrink-0">
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void open(conversation.id)}
                    title={conversation.title}
                    aria-pressed={convId === conversation.id}
                    className={`w-full max-w-48 justify-start gap-2 px-2 text-left lg:max-w-full ${convId === conversation.id ? "bg-secondary font-medium" : "text-muted-foreground"}`}
                  >
                    <MessageSquare className="size-3.5 shrink-0" />
                    <span className="truncate">{conversation.title}</span>
                  </Button>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </aside>

      <section className="flex min-w-0 flex-col" aria-label="Assistente Renda IA">
        <header className="flex items-center justify-between gap-2 border-b border-border pb-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-md bg-accent text-accent-foreground">
              <Compass className="size-5" />
            </span>
            <div className="min-w-0">
              <h1 className="text-base font-semibold tracking-normal sm:text-lg">
                Assistente Renda IA
              </h1>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Ideias claras. Próximos passos.
              </p>
            </div>
          </div>
          {messages.length > 0 ? (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Limpar conversa"
              title="Limpar conversa"
              onClick={newConversation}
              disabled={busy}
            >
              <Trash2 className="size-4" />
            </Button>
          ) : null}
        </header>
        <Conversation
          key={messages.length === 0 ? "empty" : "messages"}
          initial={messages.length === 0 ? false : "smooth"}
          className="h-[45dvh] min-h-56 flex-none sm:h-[60dvh]"
        >
          <ConversationContent className="gap-5 px-0 py-6 sm:px-1">
            {messages.length === 0 ? (
              <div className="space-y-5">
                <div className="space-y-2">
                  <h2 className="text-lg font-medium tracking-normal">
                    Como posso ajudar você a avançar hoje?
                  </h2>
                  <p className="max-w-xl text-sm leading-6 text-muted-foreground">
                    Vamos transformar sua ideia em um próximo passo concreto.
                  </p>
                </div>
                <div className="grid min-w-0 gap-2 sm:grid-cols-2">
                  {SUGGESTIONS.map((suggestion) => (
                    <Button
                      key={suggestion}
                      variant="outline"
                      disabled={busy || historyLoading}
                      className="h-auto min-h-12 w-full min-w-0 justify-start whitespace-normal px-3 py-3 text-left text-xs font-normal leading-5"
                      onClick={() => void send(suggestion)}
                    >
                      {suggestion}
                    </Button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((message) => (
                <Message
                  key={message.id}
                  from={message.role === "user" ? "user" : "assistant"}
                  className="min-w-0 max-w-full"
                >
                  <MessageContent
                    className={
                      message.role === "user"
                        ? "group-[.is-user]:bg-primary group-[.is-user]:text-primary-foreground"
                        : "w-full leading-7"
                    }
                  >
                    {message.role === "user" ? (
                      <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                        {message.content}
                      </p>
                    ) : (
                      <MessageResponse className="break-words [overflow-wrap:anywhere] [&_pre]:max-w-full [&_pre]:overflow-x-auto">
                        {message.content}
                      </MessageResponse>
                    )}
                  </MessageContent>
                  {message.role === "assistant" ? (
                    <div className="flex items-center gap-1 text-muted-foreground">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 px-2 text-xs"
                        onClick={() => void copyMessage(message.id, message.content)}
                      >
                        {copiedId === message.id ? (
                          <Check className="size-3" />
                        ) : (
                          <Clipboard className="size-3" />
                        )}
                        {copiedId === message.id ? "Copiado" : "Copiar"}
                      </Button>
                      {message.id ===
                      [...messages].reverse().find((m) => m.role === "assistant")?.id ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-8 px-2 text-xs"
                          onClick={() => void regenerate()}
                          disabled={busy || historyLoading}
                        >
                          <RefreshCw className="size-3" /> Refazer
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </Message>
              ))
            )}
            {busy ? (
              <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin motion-reduce:animate-none" /> Preparando
                sua resposta...
              </p>
            ) : null}
            {historyLoading ? (
              <p role="status" className="text-sm text-muted-foreground">
                Carregando conversa...
              </p>
            ) : null}
          </ConversationContent>
          <ConversationScrollButton aria-label="Ir para a última mensagem" />
        </Conversation>
        <div className="sticky bottom-0 z-10 bg-surface pb-2 pt-3">
          <PromptInput
            maxFiles={0}
            onSubmit={({ text }) => {
              void send(text);
            }}
            className="[&_[data-slot=input-group]]:bg-background"
          >
            <PromptInputTextarea
              ref={textareaRef}
              value={input}
              rows={2}
              maxLength={4000}
              aria-label="Mensagem para o assistente"
              placeholder="Escreva sua mensagem..."
              className="min-h-20 text-base sm:text-sm"
              onChange={(event) => setInput(event.target.value)}
            />
            <PromptInputFooter className="justify-end">
              <PromptInputSubmit
                status={busy ? "submitted" : "ready"}
                aria-label="Enviar"
                title="Enviar mensagem"
                className="size-9 shrink-0"
                disabled={busy || historyLoading || !input.trim()}
              >
                {busy ? (
                  <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
                ) : (
                  <ArrowUp className="size-4" />
                )}
              </PromptInputSubmit>
            </PromptInputFooter>
          </PromptInput>
        </div>
      </section>
    </div>
  );
}
