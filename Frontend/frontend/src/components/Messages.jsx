import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Check, CheckCheck, Inbox as InboxIcon, MessageCircle, PenSquare, Search, Send, ShieldCheck, Sparkles } from "lucide-react";
import {
  getConversations,
  getMe,
  getMessageContacts,
  getSchoolConversations,
  getSchoolThread,
  getThread,
  listSchools,
  sendMessage,
} from "../api/client";

// Messages page: students chat with the teachers of their school, staff with
// students and each other. Admins also get a read-only "School conversations"
// tab (the owner picks which school). New messages arrive by polling while the
// page is open; the bell and the Messages button show unread ones elsewhere.

const THREAD_POLL_MS = 4000;
const LIST_POLL_MS = 15000;
const ROLE_LABEL = { ADMIN: "Admin", TEACHER: "Teacher", USER: "Student" };

const timeOf = (iso) => {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString([], { day: "numeric", month: "short" });
};

const dayKey = (iso) => new Date(iso).toDateString();
const dayLabel = (iso) => {
  const d = new Date(iso);
  const today = new Date();
  const yest = new Date();
  yest.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yest.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
};

const ROLE_PILL = {
  ADMIN: "bg-amber-500/15 text-amber-600 dark:text-amber-300",
  TEACHER: "bg-[#8B73F5]/15 text-[#7A5FEA] dark:text-[#B8A6FF]",
  USER: "bg-[#5B8DEF]/15 text-[#3A5FCB] dark:text-[#9DBBFF]",
};

const STARTERS = {
  USER: ["Hello! I have a doubt.", "Could you explain this topic again?", "Thank you!"],
  TEACHER: ["Hello! How can I help?", "Please check today's quiz.", "Well done! Keep it up."],
};

// Adds messages not already shown (two checks can overlap on a slow connection).
function mergeById(prev, fresh) {
  const seen = new Set((prev ?? []).map((m) => m.id));
  const added = fresh.filter((m) => !seen.has(m.id));
  return added.length ? [...(prev ?? []), ...added].sort((a, b) => a.id - b.id) : prev ?? [];
}

const roleLine = (p) =>
  p.role === "USER" ? (p.standard ? `Student · Class ${p.standard}` : "Student") : ROLE_LABEL[p.role] ?? "";

// "Anil Kumar" -> AK; a single word gives its first two letters ("Manideep" -> MA),
// or its capitals when it has two or more ("AMadhavarao" -> AM).
const initials = (name) => {
  const words = (name || "?").split(/[\s._]+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  const word = words[0] ?? "?";
  const caps = word.match(/[A-Z]/g);
  return (caps && caps.length >= 2 ? caps.slice(0, 2).join("") : word.slice(0, 2)).toUpperCase();
};

function Avatar({ person, size = 36 }) {
  const staff = person.role && person.role !== "USER";
  return (
    <span
      className="flex flex-shrink-0 items-center justify-center rounded-full font-semibold text-white shadow-sm ring-2 ring-white/10"
      style={{
        width: size,
        height: size,
        fontSize: Math.max(11, Math.round(size * 0.36)),
        background: staff ? "linear-gradient(135deg,#8B73F5,#6A4DE0)" : "linear-gradient(135deg,#6E9BFF,#3A5FCB)",
      }}
      aria-hidden="true"
    >
      {initials(person.fullName || person.username)}
    </span>
  );
}

function RolePill({ person }) {
  const key = person.role || "USER";
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${ROLE_PILL[key] ?? ROLE_PILL.USER}`}>
      {roleLine(person)}
    </span>
  );
}

// Runs fn every ms while the tab is visible (and once straight away).
function usePolling(fn, ms, active) {
  const saved = useRef(fn);
  useEffect(() => {
    saved.current = fn;
  }, [fn]);
  useEffect(() => {
    if (!active) return undefined;
    saved.current();
    const id = setInterval(() => {
      if (document.visibilityState === "visible") saved.current();
    }, ms);
    return () => clearInterval(id);
  }, [ms, active]);
}

export default function Messages({ currentUsername, role, initialWith }) {
  const isAdmin = role === "ADMIN";
  const [tab, setTab] = useState("inbox");
  const [owner, setOwner] = useState(false);

  useEffect(() => {
    if (!isAdmin) return undefined;
    let cancelled = false;
    getMe()
      .then((me) => {
        if (cancelled) return;
        setOwner(!!me.owner);
        if (me.owner) setTab("school"); // the owner doesn't chat; they review schools
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  return (
    <div className="mx-auto flex h-full w-full max-w-6xl flex-col px-3 py-4 sm:px-6 sm:py-6">
      <style>{`@keyframes message-in{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}@media(prefers-reduced-motion:reduce){[style*="message-in"]{animation:none!important}}`}</style>
      <div className="relative mb-4 flex flex-wrap items-center justify-between gap-3 overflow-hidden rounded-2xl border border-[#5B8DEF]/20 bg-gradient-to-br from-[#5B8DEF]/15 via-[#8B73F5]/10 to-transparent px-4 py-4 sm:px-5">
        <div aria-hidden="true" className="pointer-events-none absolute -right-8 -top-10 h-36 w-36 rounded-full bg-[#8B73F5]/20 blur-3xl" />
        <div className="relative flex items-center gap-3.5">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-[#6E9BFF] to-[#6A4DE0] text-white shadow-lg shadow-[#5B8DEF]/30">
            <MessageCircle size={22} aria-hidden="true" />
          </span>
          <div>
            <h1 className="font-[Sora] text-2xl font-semibold tracking-tight text-[var(--text)]">Messages</h1>
            <p className="text-[13px] text-[var(--muted)]">
              {role === "USER" ? "Chat with the teachers of your school." : "Chat with students and staff of your school."}
            </p>
          </div>
        </div>
        {isAdmin && (
          <div className="relative flex rounded-xl border border-[var(--divider)] bg-[var(--surface)]/60 p-0.5 text-[13px] backdrop-blur" role="tablist">
            {!owner && (
              <button
                type="button"
                role="tab"
                aria-selected={tab === "inbox"}
                onClick={() => setTab("inbox")}
                className={`rounded-[10px] px-3 py-1.5 font-medium transition-colors ${tab === "inbox" ? "bg-[#5B8DEF] text-white shadow" : "text-[var(--muted)] hover:text-[var(--text)]"}`}
              >
                My messages
              </button>
            )}
            <button
              type="button"
              role="tab"
              aria-selected={tab === "school"}
              onClick={() => setTab("school")}
              className={`flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 font-medium transition-colors ${tab === "school" ? "bg-[#5B8DEF] text-white shadow" : "text-[var(--muted)] hover:text-[var(--text)]"}`}
            >
              <ShieldCheck size={14} aria-hidden="true" /> School conversations
            </button>
          </div>
        )}
      </div>

      {tab === "school" ? (
        <SchoolReview owner={owner} />
      ) : (
        // Keyed so a notification for another chat opens it fresh.
        <Inbox key={initialWith ?? "inbox"} currentUsername={currentUsername} role={role} initialWith={initialWith} />
      )}
    </div>
  );
}

function Inbox({ currentUsername, role, initialWith }) {
  const [conversations, setConversations] = useState(null);
  const [selected, setSelected] = useState(initialWith || null); // username
  const [composing, setComposing] = useState(false);
  const [contacts, setContacts] = useState(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("all"); // all | unread
  const [search, setSearch] = useState("");

  const loadConversations = useCallback(() => {
    getConversations()
      .then(setConversations)
      .catch((err) => setError(err.response?.data?.message ?? "Couldn't load your messages."));
  }, []);
  usePolling(loadConversations, LIST_POLL_MS, true);

  function openComposer() {
    setComposing(true);
    setSelected(null);
    if (!contacts) {
      getMessageContacts()
        .then(setContacts)
        .catch(() => setContacts([]));
    }
  }

  const person = useMemo(() => {
    if (!selected) return null;
    return (
      conversations?.find((c) => c.username === selected) ??
      contacts?.find((c) => c.username === selected) ?? { username: selected, fullName: selected }
    );
  }, [selected, conversations, contacts]);

  const showingDetail = !!selected || composing;
  const unreadTotal = (conversations ?? []).reduce((n, c) => n + (c.unread || 0), 0);
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (conversations ?? []).filter(
      (c) =>
        (filter === "all" || c.unread > 0) &&
        (!q || c.fullName.toLowerCase().includes(q) || c.username.toLowerCase().includes(q))
    );
  }, [conversations, filter, search]);

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden rounded-2xl border border-[var(--divider)] bg-[var(--surface)]/70 shadow-[0_10px_40px_-20px_rgba(40,70,160,0.35)]">
      {/* Conversation list */}
      <aside
        className={`${showingDetail ? "hidden md:flex" : "flex"} w-full min-w-0 flex-col border-r border-[var(--divider)] md:w-80 md:flex-shrink-0`}
      >
        <div className="space-y-3 border-b border-[var(--divider)] px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-sm font-semibold text-[var(--text)]">
              Chats
              {unreadTotal > 0 && (
                <span className="rounded-full bg-[#5B8DEF] px-2 py-0.5 text-[11px] font-semibold text-white">{unreadTotal} new</span>
              )}
            </span>
            <button
              type="button"
              onClick={openComposer}
              className="flex items-center gap-1.5 rounded-xl bg-gradient-to-br from-[#6E9BFF] to-[#5B8DEF] px-3 py-1.5 text-[13px] font-semibold text-white shadow-md shadow-[#5B8DEF]/25 transition-all hover:-translate-y-0.5 hover:shadow-lg"
            >
              <PenSquare size={14} aria-hidden="true" /> New
            </button>
          </div>
          <div className="relative">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dim)]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search chats…"
              className="w-full rounded-xl border border-[var(--divider)] bg-[var(--bg)] py-2 pl-8 pr-3 text-[13px] text-[var(--text)] outline-none transition-colors focus:border-[#5B8DEF]"
            />
          </div>
          <div className="flex gap-1.5 text-[12px]" role="tablist" aria-label="Filter chats">
            {[["all", "All"], ["unread", "Unread"]].map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={filter === key}
                onClick={() => setFilter(key)}
                className={`rounded-full px-3 py-1 font-medium transition-colors ${
                  filter === key ? "bg-[#5B8DEF]/15 text-[#3A5FCB] dark:text-[#9DBBFF]" : "text-[var(--muted)] hover:bg-[var(--surface-2)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {error && <p className="px-4 py-3 text-sm text-[var(--error-text)]">{error}</p>}
          {conversations === null ? (
            <div className="space-y-3 px-4 py-4" aria-label="Loading chats">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="flex animate-pulse items-center gap-3">
                  <span className="h-10 w-10 rounded-full bg-[var(--surface-2)]" />
                  <span className="flex-1 space-y-2">
                    <span className="block h-3 w-1/2 rounded bg-[var(--surface-2)]" />
                    <span className="block h-2.5 w-3/4 rounded bg-[var(--surface-2)]" />
                  </span>
                </div>
              ))}
            </div>
          ) : conversations.length === 0 ? (
            <div className="px-5 py-12 text-center text-sm text-[var(--muted)]">
              <span className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#5B8DEF]/10 text-[#5B8DEF]">
                <InboxIcon size={26} aria-hidden="true" />
              </span>
              <p className="font-medium text-[var(--text)]">No messages yet</p>
              <p className="mt-1">{role === "USER" ? "Start a chat with one of your teachers." : "Start a chat with a student or colleague."}</p>
              <button type="button" onClick={openComposer} className="mt-4 rounded-xl bg-[#5B8DEF] px-4 py-2 text-[13px] font-semibold text-white hover:opacity-90">
                Start a chat
              </button>
            </div>
          ) : visible.length === 0 ? (
            <p className="px-5 py-10 text-center text-sm text-[var(--muted)]">{filter === "unread" ? "You're all caught up." : "No chats match that search."}</p>
          ) : (
            <ul>
              {visible.map((c) => (
                <li key={c.username}>
                  <button
                    type="button"
                    onClick={() => {
                      setSelected(c.username);
                      setComposing(false);
                    }}
                    className={`relative flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-[#5B8DEF]/8 ${
                      selected === c.username ? "bg-[#5B8DEF]/12" : ""
                    }`}
                  >
                    {selected === c.username && <span aria-hidden="true" className="absolute inset-y-2 left-0 w-1 rounded-r-full bg-[#5B8DEF]" />}
                    <Avatar person={c} size={42} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className={`truncate text-sm ${c.unread ? "font-semibold" : "font-medium"} text-[var(--text)]`}>
                          {c.fullName}
                        </span>
                        <span className={`flex-shrink-0 text-[11px] ${c.unread ? "font-semibold text-[#5B8DEF]" : "text-[var(--dim)]"}`}>{timeOf(c.lastAt)}</span>
                      </span>
                      <span className="flex items-center justify-between gap-2">
                        <span className={`truncate text-[12.5px] ${c.unread ? "text-[var(--text)]" : "text-[var(--muted)]"}`}>
                          {c.lastFrom === currentUsername ? "You: " : ""}
                          {c.lastMessage}
                        </span>
                        {c.unread > 0 && (
                          <span className="flex h-5 min-w-5 flex-shrink-0 items-center justify-center rounded-full bg-[#5B8DEF] px-1.5 text-[11px] font-semibold text-white">
                            {c.unread}
                          </span>
                        )}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>

      {/* Thread, composer or empty state */}
      <section className={`${showingDetail ? "flex" : "hidden md:flex"} min-w-0 flex-1 flex-col`}>
        {composing ? (
          <ContactPicker
            contacts={contacts}
            role={role}
            onBack={() => setComposing(false)}
            onPick={(username) => {
              setComposing(false);
              setSelected(username);
            }}
          />
        ) : selected ? (
          <Thread
            key={selected}
            person={person}
            currentUsername={currentUsername}
            onBack={() => setSelected(null)}
            onSent={loadConversations}
          />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
            <span className="flex h-16 w-16 items-center justify-center rounded-3xl bg-gradient-to-br from-[#6E9BFF]/20 to-[#8B73F5]/20 text-[#5B8DEF]">
              <MessageCircle size={30} aria-hidden="true" />
            </span>
            <p className="font-[Sora] text-lg font-semibold text-[var(--text)]">Your conversations</p>
            <p className="max-w-xs text-sm text-[var(--muted)]">Pick a chat on the left, or start a new one.</p>
            <button type="button" onClick={openComposer} className="rounded-xl bg-[#5B8DEF] px-4 py-2 text-[13px] font-semibold text-white shadow-md shadow-[#5B8DEF]/25 hover:opacity-90">
              New message
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

function ContactPicker({ contacts, role, onBack, onPick }) {
  const [query, setQuery] = useState("");
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matching = (contacts ?? []).filter(
      (c) => !q || c.fullName.toLowerCase().includes(q) || c.username.toLowerCase().includes(q) || c.standard === q
    );
    const out = new Map();
    for (const c of matching) {
      const key = c.role === "USER" ? (c.standard ? `Class ${c.standard}` : "Students") : "Teachers & staff";
      if (!out.has(key)) out.set(key, []);
      out.get(key).push(c);
    }
    return [...out.entries()];
  }, [contacts, query]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-[var(--divider)] px-3 py-3">
        <button type="button" onClick={onBack} aria-label="Back" className="rounded-full p-1.5 text-[var(--muted)] hover:bg-[var(--surface-2)]">
          <ArrowLeft size={18} />
        </button>
        <div className="relative min-w-0 flex-1">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dim)]" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={role === "USER" ? "Search teachers…" : "Search by name or class…"}
            className="w-full rounded-lg border border-[var(--divider)] bg-[var(--bg)] py-2 pl-9 pr-3 text-sm text-[var(--text)] outline-none focus:border-[#5B8DEF]"
          />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {contacts === null ? (
          <p className="px-3 py-4 text-sm text-[var(--muted)]">Loading…</p>
        ) : groups.length === 0 ? (
          <p className="px-3 py-4 text-sm text-[var(--muted)]">
            {contacts.length === 0 ? "There's nobody in your school to message yet." : "No one matches that search."}
          </p>
        ) : (
          groups.map(([label, people]) => (
            <div key={label} className="mb-2">
              <p className="sticky top-0 z-10 bg-[var(--surface)]/95 px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--dim)] backdrop-blur">{label}</p>
              {people.map((p) => (
                <button
                  key={p.username}
                  type="button"
                  onClick={() => onPick(p.username)}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors hover:bg-[#5B8DEF]/10"
                >
                  <Avatar person={p} size={38} />
                  <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
                    <span className="block truncate text-sm font-medium text-[var(--text)]">{p.fullName}</span>
                    <RolePill person={p} />
                  </span>
                </button>
              ))}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function Thread({ person, currentUsername, onBack, onSent }) {
  const [items, setItems] = useState(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const lastId = useRef(0);
  const inFlight = useRef(false);
  const endRef = useRef(null);

  const poll = useCallback(() => {
    if (inFlight.current) return; // the previous check hasn't answered yet
    inFlight.current = true;
    getThread(person.username, lastId.current)
      .then((fresh) => {
        if (fresh.length) lastId.current = Math.max(lastId.current, fresh[fresh.length - 1].id);
        // Opening the chat reads their messages, which also clears their bell entry.
        if (fresh.some((m) => m.from !== currentUsername)) {
          document.dispatchEvent(new CustomEvent("learnmate:notifications-changed"));
        }
        setItems((prev) => mergeById(prev, fresh));
      })
      .catch((err) => setError(err.response?.data?.message ?? "Couldn't load this chat."))
      .finally(() => {
        inFlight.current = false;
      });
  }, [person.username, currentUsername]);
  usePolling(poll, THREAD_POLL_MS, true);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [items]);

  async function send(e) {
    e?.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setError("");
    try {
      const sent = await sendMessage(person.username, text);
      setDraft("");
      setItems((prev) => mergeById(prev, [sent]));
      onSent?.();
    } catch (err) {
      setError(err.response?.data?.message ?? "Couldn't send. Please try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center gap-3 border-b border-[var(--divider)] bg-[var(--surface)]/60 px-3 py-3 backdrop-blur sm:px-4">
        <button type="button" onClick={onBack} aria-label="Back to chats" className="rounded-full p-1.5 text-[var(--muted)] hover:bg-[var(--surface-2)] md:hidden">
          <ArrowLeft size={18} />
        </button>
        <Avatar person={person} size={40} />
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-[var(--text)]">{person.fullName || person.username}</p>
          <RolePill person={person} />
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto bg-[radial-gradient(circle_at_20%_0%,rgba(91,141,239,0.06),transparent_45%)] px-3 py-4 sm:px-5">
        {items === null ? (
          <p className="text-sm text-[var(--muted)]">Loading…</p>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-3 pt-10 text-center">
            <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#5B8DEF]/10 text-[#5B8DEF]">
              <Sparkles size={24} aria-hidden="true" />
            </span>
            <p className="text-sm text-[var(--muted)]">Say hello to start the conversation.</p>
            <div className="flex flex-wrap justify-center gap-2">
              {(STARTERS[person.role === "USER" ? "TEACHER" : "USER"] ?? STARTERS.USER).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setDraft(t)}
                  className="rounded-full border border-[#5B8DEF]/25 px-3 py-1.5 text-[12.5px] text-[var(--muted)] transition-colors hover:border-[#5B8DEF]/60 hover:text-[var(--text)]"
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <MessageList items={items} isMine={(m) => m.from === currentUsername} />
        )}
        <div ref={endRef} />
      </div>

      <form onSubmit={send} className="border-t border-[var(--divider)] px-3 py-3 sm:px-4">
        {error && <p className="mb-2 text-[13px] text-[var(--error-text)]">{error}</p>}
        <div className="flex items-end gap-2">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) send(e);
            }}
            rows={1}
            maxLength={2000}
            placeholder="Write a message…"
            className="max-h-32 min-h-[44px] flex-1 resize-none rounded-2xl border border-[var(--divider)] bg-[var(--bg)] px-4 py-3 text-sm text-[var(--text)] outline-none transition-colors focus:border-[#5B8DEF]"
          />
          <button
            type="submit"
            disabled={!draft.trim() || sending}
            aria-label="Send"
            className="flex h-[44px] w-[44px] flex-shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#6E9BFF] to-[#5B8DEF] text-white shadow-md shadow-[#5B8DEF]/30 transition-all hover:scale-105 disabled:scale-100 disabled:opacity-40 disabled:shadow-none"
          >
            <Send size={17} />
          </button>
        </div>
        {draft.length > 1700 && <p className="mt-1 text-right text-[11px] text-[var(--dim)]">{draft.length}/2000</p>}
      </form>
    </div>
  );
}

// Messages with a date divider per day; consecutive ones from the same sender sit
// closer together and only the last of a run gets the "tail" corner and the time.
function MessageList({ items, isMine, senderOf }) {
  return (
    <div>
      {items.map((m, i) => {
        const prev = items[i - 1];
        const next = items[i + 1];
        const newDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt);
        const sameAsPrev = !newDay && prev && prev.from === m.from;
        const lastOfRun = !next || next.from !== m.from || dayKey(next.createdAt) !== dayKey(m.createdAt);
        return (
          <div key={m.id}>
            {newDay && (
              <div className="my-4 flex items-center justify-center">
                <span className="rounded-full bg-[var(--surface-2)] px-3 py-1 text-[11px] font-medium text-[var(--muted)]">{dayLabel(m.createdAt)}</span>
              </div>
            )}
            <Bubble
              message={m}
              mine={isMine(m)}
              tail={lastOfRun}
              sender={senderOf?.(m)}
              showName={!sameAsPrev}
              className={sameAsPrev ? "mt-0.5" : "mt-2.5"}
            />
          </div>
        );
      })}
    </div>
  );
}

// `sender` (when given, e.g. in the admin's read-only view) names who wrote each message:
// an initials avatar beside the bubble and the name + role above the first of a run.
function Bubble({ message, mine, tail = true, className = "", sender, showName = false }) {
  return (
    <div
      className={`flex items-end gap-2 ${mine ? "flex-row-reverse" : ""} ${className}`}
      style={{ animation: "message-in 240ms cubic-bezier(0.22,1,0.36,1) both" }}
    >
      {sender && (tail ? <Avatar person={sender} size={30} /> : <span className="w-[30px] flex-shrink-0" aria-hidden="true" />)}
      <div className={`flex min-w-0 max-w-[80%] flex-col sm:max-w-[70%] ${mine ? "items-end" : "items-start"}`}>
        {sender && showName && (
          <span className="mb-0.5 flex items-center gap-1.5 px-1 text-[11.5px] font-semibold text-[var(--muted)]">
            {sender.fullName || sender.username}
            <RolePill person={sender} />
          </span>
        )}
      <div
        className={`rounded-2xl px-3.5 py-2 text-sm leading-relaxed shadow-sm ${
          mine
            ? `${tail ? "rounded-br-md" : ""} bg-gradient-to-br from-[#6E9BFF] to-[#3A5FCB] text-white`
            : `${tail ? "rounded-bl-md" : ""} border border-[var(--divider)] bg-[var(--surface-2)] text-[var(--text)]`
        }`}
      >
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{message.body}</p>
        {tail && (
          <p className={`mt-0.5 flex items-center justify-end gap-1 text-[10.5px] ${mine ? "text-white/75" : "text-[var(--dim)]"}`}>
            {timeOf(message.createdAt)}
            {mine && (message.readAt ? <CheckCheck size={13} aria-label="Seen" /> : <Check size={13} aria-label="Sent" />)}
          </p>
        )}
      </div>
      </div>
    </div>
  );
}

// Admins: read-only view of the conversations in their school (the owner picks the school).
function SchoolReview({ owner }) {
  const [schools, setSchools] = useState([]);
  const [school, setSchool] = useState("");
  // Results are stored with the school / conversation they belong to, so switching
  // shows "Loading…" until the new ones arrive instead of the previous school's.
  const [loadedList, setLoadedList] = useState({ school: null, list: null });
  const [openState, setOpen] = useState(null); // { school, conversation }
  const [loadedThread, setLoadedThread] = useState({ key: null, items: null });
  const [error, setError] = useState("");
  const conversations = loadedList.school === school ? loadedList.list : null;
  const open = openState && openState.school === school ? openState.conversation : null;
  const openKey = open ? `${school}|${open.a.username}|${open.b.username}` : null;
  const thread = loadedThread.key === openKey ? loadedThread.items : null;

  useEffect(() => {
    if (!owner) return undefined;
    let cancelled = false;
    listSchools()
      .then((list) => {
        if (cancelled) return;
        setSchools(list);
        if (list.length) setSchool(list[0].name);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [owner]);

  useEffect(() => {
    if (owner && !school) return undefined;
    let cancelled = false;
    getSchoolConversations(owner ? school : undefined)
      .then((data) => !cancelled && setLoadedList({ school, list: data }))
      .catch((err) => !cancelled && setError(err.response?.data?.message ?? "Couldn't load conversations."));
    return () => {
      cancelled = true;
    };
  }, [owner, school]);

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    getSchoolThread(open.a.username, open.b.username, owner ? school : undefined)
      .then((data) => !cancelled && setLoadedThread({ key: openKey, items: data }))
      .catch(() => !cancelled && setLoadedThread({ key: openKey, items: [] }));
    return () => {
      cancelled = true;
    };
  }, [open, openKey, owner, school]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3 text-[13px] text-[var(--muted)]">
        <ShieldCheck size={15} aria-hidden="true" />
        <span>Read-only. Students and teachers aren&apos;t told when you open a conversation.</span>
        {owner && (
          <select
            value={school}
            onChange={(e) => setSchool(e.target.value)}
            className="ml-auto rounded-lg border border-[var(--divider)] bg-[var(--bg)] px-3 py-1.5 text-sm text-[var(--text)]"
            aria-label="School"
          >
            {schools.map((s) => (
              <option key={s.id} value={s.name}>
                {s.name}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="flex min-h-0 flex-1 overflow-hidden rounded-2xl border border-[var(--divider)] bg-[var(--surface)]/70">
        <aside className={`${open ? "hidden md:block" : "block"} w-full overflow-y-auto border-r border-[var(--divider)] md:w-96 md:flex-shrink-0`}>
          {error && <p className="px-4 py-3 text-sm text-[var(--error-text)]">{error}</p>}
          {conversations === null ? (
            <p className="px-4 py-6 text-sm text-[var(--muted)]">Loading…</p>
          ) : conversations.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-[var(--muted)]">No conversations in this school yet.</p>
          ) : (
            <ul>
              {conversations.map((c) => (
                <li key={`${c.a.username}|${c.b.username}`}>
                  <button
                    type="button"
                    onClick={() => setOpen({ school, conversation: c })}
                    className={`w-full px-4 py-3 text-left hover:bg-[#5B8DEF]/8 ${open === c ? "bg-[#5B8DEF]/12" : ""}`}
                  >
                    <span className="flex items-center gap-3">
                      <span className="flex flex-shrink-0 -space-x-2">
                        <Avatar person={c.a} size={34} />
                        <Avatar person={c.b} size={34} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-sm font-medium text-[var(--text)]">
                            {c.a.fullName} <span className="text-[var(--dim)]">↔</span> {c.b.fullName}
                          </span>
                          <span className="flex-shrink-0 text-[11px] text-[var(--dim)]">{timeOf(c.lastAt)}</span>
                        </span>
                        <span className="block truncate text-[12.5px] text-[var(--muted)]">
                          {c.messageCount} message{c.messageCount === 1 ? "" : "s"} · {c.lastMessage}
                        </span>
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>
        <section className={`${open ? "flex" : "hidden md:flex"} min-w-0 flex-1 flex-col`}>
          {!open ? (
            <div className="flex flex-1 items-center justify-center px-6 text-center text-sm text-[var(--muted)]">
              Pick a conversation to read it.
            </div>
          ) : (
            <>
              <header className="flex items-center gap-3 border-b border-[var(--divider)] px-3 py-3 sm:px-4">
                <button type="button" onClick={() => setOpen(null)} aria-label="Back" className="rounded-full p-1.5 text-[var(--muted)] hover:bg-[var(--surface-2)] md:hidden">
                  <ArrowLeft size={18} />
                </button>
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5">
                  {[open.a, open.b].map((p, i) => (
                    <span key={p.username} className="flex min-w-0 items-center gap-2">
                      {i === 1 && <span className="text-[var(--dim)]" aria-hidden="true">↔</span>}
                      <Avatar person={p} size={32} />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold text-[var(--text)]">{p.fullName}</span>
                        <RolePill person={p} />
                      </span>
                    </span>
                  ))}
                </div>
              </header>
              <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-4 sm:px-5">
                {thread === null ? (
                  <p className="text-sm text-[var(--muted)]">Loading…</p>
                ) : (
                  <MessageList
                    items={thread}
                    isMine={(m) => m.from === open.a.username}
                    senderOf={(m) => (m.from === open.a.username ? open.a : open.b)}
                  />
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
