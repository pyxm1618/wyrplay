"use client";
/* eslint-disable @next/next/no-img-element -- Original local illustration. */
import { Suspense, useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { DocumentBoundaryLink as Link } from "@/components/navigation/document-boundary-link";
import { useSearchParams, useRouter } from "next/navigation";
import type { Question } from "../../types";
import { finderSessionKey, resolveQuestionPool, questionPoolUrl } from "../../domain/play-session";
import { useSavedQuestions } from "../use-saved-questions";
import { DuelArena } from "../duel-arena";
import { PresenterModal, tryEnterFullscreen } from "../presenter-modal";
import { PlayArtwork } from "./art";
import { FinderIcon } from "../finder/icon";

const subscribeNoop = () => () => {};
function readHasFinderSession(): boolean {
  try {
    return Boolean(sessionStorage.getItem(finderSessionKey));
  } catch {
    return false;
  }
}

function PlaySessionFallback() {
  return (
    <div className="play-toolbar" aria-busy="true">
      <Link href="/find-questions">← Back to questions</Link>
      <span className="text-sm font-medium text-muted">Loading play session…</span>
    </div>
  );
}

function PlaySession({
  questions,
  authEnabled,
}: {
  readonly questions: readonly Question[];
  readonly authEnabled: boolean;
}) {
  const search = useSearchParams();
  const router = useRouter();
  const setParam = search.get("set");
  const questionParam = search.get("question");
  const presentParam = search.get("present") === "1";
  const pool = useMemo(() => resolveQuestionPool(questions, setParam), [questions, setParam]);
  const requestedIndex = questionParam ? pool.findIndex((q) => q.id === questionParam) : -1;
  const [index, setIndex] = useState(() =>
    pool.length > 0 ? Math.min(Math.max(0, requestedIndex), pool.length - 1) : 0,
  );
  const [present, setPresent] = useState(presentParam);
  const [syncedSearch, setSyncedSearch] = useState({ setParam, questionParam });
  const [syncedPresentParam, setSyncedPresentParam] = useState(presentParam);

  if (syncedSearch.setParam !== setParam || syncedSearch.questionParam !== questionParam) {
    const setChanged = syncedSearch.setParam !== setParam;
    setSyncedSearch({ setParam, questionParam });
    const nextIndex =
      pool.length === 0
        ? 0
        : requestedIndex >= 0
          ? requestedIndex
          : setChanged
            ? 0
            : Math.min(Math.max(0, index), pool.length - 1);
    if (nextIndex !== index) {
      setIndex(nextIndex);
    }
  }

  if (syncedPresentParam !== presentParam) {
    setSyncedPresentParam(presentParam);
    if (present !== presentParam) {
      setPresent(presentParam);
    }
  }

  const hasFinderSession = useSyncExternalStore(subscribeNoop, readHasFinderSession, () => false);
  const presentButtonRef = useRef<HTMLButtonElement>(null);
  const { savedIds, notice: savedNotice, toggleSaved } = useSavedQuestions(authEnabled);
  const saved = savedIds ?? [];
  const [notice, setNotice] = useState("");

  const clampedIndex = pool.length > 0 ? Math.min(Math.max(0, index), pool.length - 1) : 0;
  const question = pool[clampedIndex];
  const browseHref = hasFinderSession ? "/find-questions?restore=1" : "/find-questions";

  const move = useCallback(
    (next: number) => {
      if (pool.length === 0) return;
      const bounded = Math.min(Math.max(0, next), pool.length - 1);
      setIndex(bounded);
      const params = new URLSearchParams(search.toString());
      if (pool[bounded]) params.set("question", pool[bounded].id);
      router.replace(`/play?${params}`, { scroll: false });
    },
    [pool, router, search],
  );

  const closePresenter = useCallback(() => {
    setPresent(false);
    if (search.has("present")) {
      const params = new URLSearchParams(search.toString());
      params.delete("present");
      const queryString = params.toString();
      router.replace(queryString ? `/play?${queryString}` : "/play", { scroll: false });
    }
  }, [router, search]);

  async function share() {
    if (!question) return;
    const url = new URL(location.href);
    url.searchParams.delete("present");
    url.searchParams.set("question", question.id);
    try {
      if (navigator.share) await navigator.share({ title: question.question, url: url.href });
      else {
        await navigator.clipboard.writeText(url.href);
        setNotice("Question link copied.");
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError"))
        setNotice("Could not share. Copy the page address to share this question.");
    }
  }
  return (
    <>
      <div className="play-toolbar">
        <Link href={browseHref}>← Back to questions</Link>
        <div className="topic-pills">
          {question?.topics.slice(0, 3).map((t) => (
            <span key={t}>{t.replaceAll("-", " ")}</span>
          ))}
        </div>
        <div className="question-navigation">
          <button
            type="button"
            aria-label="Previous question"
            disabled={clampedIndex === 0}
            onClick={() => move(clampedIndex - 1)}
          >
            ←
          </button>
          <b>
            {pool.length ? clampedIndex + 1 : 0} / {pool.length}
            {question && clampedIndex === pool.length - 1 ? " — Last question" : ""}
          </b>
          <button
            type="button"
            aria-label="Next question"
            disabled={clampedIndex >= pool.length - 1}
            onClick={() => move(clampedIndex + 1)}
          >
            →
          </button>
        </div>
      </div>
      {!question ? (
        <section id="play" className="play-notice" role="status">
          No approved questions in this set. Return to questions to choose another set.
        </section>
      ) : (
        <DuelArena
          key={question.id}
          appearance="illustrated-play"
          question={question}
          nextQuestionId={clampedIndex < pool.length - 1 ? pool[clampedIndex + 1]?.id : undefined}
          currentIndex={clampedIndex}
          totalQuestions={pool.length}
          onNext={() => move(Math.min(clampedIndex + 1, pool.length - 1))}
          onRandom={() => {
            if (pool.length <= 1) return;
            let nextIdx = Math.floor(Math.random() * pool.length);
            while (nextIdx === clampedIndex) {
              nextIdx = Math.floor(Math.random() * pool.length);
            }
            move(nextIdx);
          }}
        />
      )}
      {question && (
        <div className="play-actions">
          <button
            type="button"
            ref={presentButtonRef}
            onClick={() => {
              void tryEnterFullscreen();
              setPresent(true);
            }}
          >
            <FinderIcon name="screen" size={26} /> Present
          </button>
          <button
            type="button"
            aria-pressed={saved.includes(question.id)}
            disabled={savedIds === null}
            onClick={() => toggleSaved(question.id)}
          >
            <FinderIcon name="heart" size={26} /> {saved.includes(question.id) ? "Saved" : "Save"}
          </button>
          <button type="button" onClick={() => void share()}>
            <FinderIcon name="share" size={26} /> Share
          </button>
          <Link href={browseHref}>
            <FinderIcon name="list" /> Browse this set
          </Link>
          <Link href={questionPoolUrl("/print", pool)}>
            <FinderIcon name="print" /> Print
          </Link>
        </div>
      )}
      {savedNotice && (
        <p className="play-notice" role="alert">
          {savedNotice}
        </p>
      )}
      {notice && (
        <p className="play-notice" role="status">
          {notice}
        </p>
      )}
      <PresenterModal
        returnFocusRef={presentButtonRef}
        isOpen={present}
        question={question}
        currentIndex={clampedIndex}
        totalCount={pool.length}
        onNext={() => move(Math.min(clampedIndex + 1, pool.length - 1))}
        onPrev={() => move(Math.max(clampedIndex - 1, 0))}
        onClose={closePresenter}
      />
    </>
  );
}

export function PlayPage({
  questions,
  authEnabled,
}: {
  readonly questions: readonly Question[];
  readonly authEnabled: boolean;
}) {
  return (
    <div className="play-page">
      <PlayArtwork />
      <Suspense fallback={<PlaySessionFallback />}>
        <PlaySession questions={questions} authEnabled={authEnabled} />
      </Suspense>
      <aside className="play-discover">
        <img src="/finder/assets/bulb.png" alt="" />
        <div>
          <h2>Want something different?</h2>
          <p>Explore more questions or change the vibe.</p>
        </div>
        <Link href="/funny-would-you-rather-questions">😄 Funny</Link>
        <Link href="/hard-would-you-rather-questions">🧠 Hard</Link>
        <Link href="/would-you-rather-questions-for-friends">👥 Friends</Link>
        <Link href="/find-questions">▦ Browse all →</Link>
      </aside>
    </div>
  );
}
