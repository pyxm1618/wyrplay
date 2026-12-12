"use client";
/* eslint-disable @next/next/no-img-element -- Canvas previews and original local logo. */

import {
  Suspense,
  useCallback,
  useEffect,
  useState,
  startTransition,
  useMemo,
  useRef,
} from "react";
import { flushSync } from "react-dom";
import { DocumentBoundaryLink as Link } from "@/components/navigation/document-boundary-link";
import { useSearchParams } from "next/navigation";
import type { FeaturedCollectionKey, Occasion, Question } from "../../types";
import { resolveQuestionPool } from "../../domain/question-pool";
import { type FinderAge } from "../../domain/finder";
import { filterPrintQuestions, type PrintQuestionCriteria } from "../../domain/print-question-pool";
import {
  createPrintLayout,
  getPrintSheetRowContent,
  getPrintVisualGeometry,
  type PrintFormat,
  type PaperSize,
  type PrintLayout,
} from "../../domain/print-layout";
import {
  renderSinglePrintPage,
  createVectorPdf,
  pngWithDpi,
  getCardPlayUrl,
  getSheetPagePlayUrl,
  getQrDataUrl,
  getQrImage,
  getSyncQrSvgDataUrl,
  getVisualImage,
  PRINT_QR_CONFIG,
} from "./print-renderer";
import { PlayArtwork } from "./art";
import { FinderIcon } from "../finder/icon";
import { getQuestionVisual } from "../../data/question-visuals";

const printThemes: readonly [FeaturedCollectionKey, string][] = [
  ["kids", "Kids"],
  ["funny", "Funny"],
  ["hard", "Hard"],
  ["friends", "Friends"],
  ["couples", "Couples"],
];

const printAudiences: readonly [FinderAge, string][] = [
  ["kids", "Kids"],
  ["4-6", "Ages 4–6"],
  ["7-9", "Ages 7–9"],
  ["10-12", "Ages 10–12"],
  ["teens", "Teens 13–17"],
  ["adults", "Adults 18+"],
];

const printScenarios: readonly [Occasion, string][] = [
  ["classroom", "Classroom"],
  ["party", "Party"],
  ["road-trip", "Road Trip"],
  ["date-night", "Date Night"],
  ["dinner", "Dinner"],
  ["sleepover", "Sleepover"],
  ["icebreakers", "Icebreakers"],
  ["birthday-party", "Birthday Party"],
];

function PrintPageContent({
  questions,
}: {
  readonly questions: readonly Question[];
  readonly authEnabled: boolean;
}) {
  const search = useSearchParams();
  const requestedSet = search.get("set");
  const requestedPool = useMemo(
    () => resolveQuestionPool(questions, requestedSet),
    [questions, requestedSet],
  );
  const [useRequestedSet, setUseRequestedSet] = useState(requestedSet !== null);
  const [questionCriteriaDraft, setQuestionCriteriaDraft] = useState<PrintQuestionCriteria>({});
  const [questionCriteria, setQuestionCriteria] = useState<PrintQuestionCriteria>({});
  const generatedPool = useMemo(
    () => filterPrintQuestions(questions, questionCriteria),
    [questions, questionCriteria],
  );
  const availablePool = useRequestedSet ? requestedPool : generatedPool;

  const [questionCount, setQuestionCount] = useState<number | null>(null);
  const [questionCountInput, setQuestionCountInput] = useState<string>(() =>
    availablePool.length ? String(availablePool.length) : "",
  );
  const pool = useMemo(
    () => availablePool.slice(0, questionCount ?? availablePool.length),
    [availablePool, questionCount],
  );
  const [logo, setLogo] = useState<HTMLImageElement | null>(null);
  const [printQrData, setPrintQrData] = useState<Map<string, string>>(new Map());
  const [nativePrintReady, setNativePrintReady] = useState(false);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [previewSize, setPreviewSize] = useState({ width: 0, height: 0 });

  const initialFormat = search.get("format") === "sheet" ? "sheet" : "cards";
  const requestedPaper = search.get("paper");
  const initialPaper: PaperSize = requestedPaper === "a4" ? "a4" : "letter";

  const [format, setFormat] = useState<PrintFormat>(initialFormat);
  const [paper, setPaper] = useState<PaperSize>(initialPaper);
  const [marks, setMarks] = useState(true);
  const [showNumbers, setShowNumbers] = useState(true);
  const [qrCodeEnabled, setQrCodeEnabled] = useState(true);
  const [itemsPerPage, setItemsPerPage] = useState<number>(
    initialFormat === "cards" ? (initialPaper === "a4" ? 4 : 6) : 0,
  );
  const [page, setPage] = useState(0);
  const [zoom, setZoom] = useState(100);

  useEffect(() => {
    setUseRequestedSet(requestedSet !== null);
    setQuestionCount(null);
    setPage(0);
  }, [requestedSet]);

  useEffect(() => {
    const effective = Math.min(questionCount ?? availablePool.length, availablePool.length);
    setQuestionCountInput(availablePool.length ? String(effective) : "");
  }, [availablePool.length, questionCount]);

  // 资源与预览状态
  const [previewUrl, setPreviewUrl] = useState<string>("");
  const previewUrlRef = useRef("");
  const [currentCanvas, setCurrentCanvas] = useState<HTMLCanvasElement | null>(null);
  const [error, setError] = useState("");
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [isGeneratingPng, setIsGeneratingPng] = useState(false);

  // 格式切换时重置合适的每页题数
  const handleFormatChange = (newFormat: PrintFormat) => {
    setFormat(newFormat);
    if (newFormat === "cards") {
      setItemsPerPage(paper === "a4" ? 4 : 6);
    } else {
      setItemsPerPage(0);
    }
    setPage(0);
  };

  const handlePaperChange = (newPaper: PaperSize) => {
    setPaper(newPaper);
    if (format === "cards") {
      setItemsPerPage(newPaper === "a4" ? 4 : 6);
    }
    setPage(0);
  };

  // 布局计算：使用 useMemo 纯函数计算
  const layout = useMemo<PrintLayout | null>(() => {
    if (!pool.length) return null;
    return createPrintLayout(
      pool,
      format,
      paper,
      (text) => text.length * 6.2, // 估算/基准宽度
      {
        itemsPerPage: itemsPerPage > 0 ? itemsPerPage : undefined,
        showNumbers,
      },
    );
  }, [pool, format, paper, itemsPerPage, showNumbers]);

  const totalPages = layout?.pages.length ?? 0;

  // 确保当前页码在合法范围内
  useEffect(() => {
    if (page >= totalPages && totalPages > 0) {
      setPage(totalPages - 1);
    }
  }, [page, totalPages]);

  // 加载公共 Logo
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const img = new Image();
        img.src = "/play-art/logo.png";
        await img.decode();
        if (!cancelled) setLogo(img);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not load print assets");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const observer = new ResizeObserver(() => {
      const style = getComputedStyle(viewport);
      setPreviewSize({
        width:
          viewport.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
        height:
          viewport.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom),
      });
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  // 按需单页渲染当前预览 Canvas
  useEffect(() => {
    if (!layout || !totalPages) {
      const oldPreviewUrl = previewUrlRef.current;
      previewUrlRef.current = "";
      if (oldPreviewUrl) URL.revokeObjectURL(oldPreviewUrl);
      setPreviewUrl("");
      setCurrentCanvas(null);
      setPrintQrData(new Map());
      setError("");
      return;
    }
    if (!logo) return;
    let cancelled = false;

    void (async () => {
      try {
        await document.fonts.load("11px PlayBody");
        await document.fonts.load("26px PlayHand");

        const currentPageIndex = Math.min(Math.max(0, page), totalPages - 1);
        const currentPlacements = layout.pages[currentPageIndex] ?? [];
        const qrImageMap = new Map<string, HTMLImageElement>();
        const visualImageMap = new Map<string, HTMLImageElement>();

        if (format === "cards" && currentPlacements.length > 0) {
          await Promise.all(
            currentPlacements.map(async (p) => {
              const visual = getQuestionVisual(p.question.id);
              if (visual) {
                try {
                  const previewSrc = `/_next/image?url=${encodeURIComponent(visual.src)}&w=640&q=75`;
                  const img = await getVisualImage(previewSrc);
                  visualImageMap.set(p.question.id, img);
                } catch (err) {
                  console.warn("Failed to load visual image for preview", p.question.id, err);
                }
              }
            }),
          );
        }

        if (qrCodeEnabled && currentPlacements.length > 0) {
          const origin = window.location.origin;
          if (format === "sheet") {
            const pageUrl = getSheetPagePlayUrl(currentPlacements, origin);
            const img = await getQrImage(pageUrl);
            qrImageMap.set(pageUrl, img);
          } else {
            await Promise.all(
              currentPlacements.map(async (p) => {
                const cardUrl = getCardPlayUrl(p.question, origin);
                const img = await getQrImage(cardUrl);
                qrImageMap.set(cardUrl, img);
              }),
            );
          }
        }

        if (cancelled) return;

        const canvas = renderSinglePrintPage(
          layout,
          currentPageIndex,
          format,
          marks,
          logo,
          {
            showNumbers,
            qrCode: qrCodeEnabled,
            siteUrl: window.location.origin,
          },
          qrImageMap,
          visualImageMap,
        );

        if (!cancelled) {
          canvas.toBlob((blob: Blob | null) => {
            if (blob && !cancelled) {
              const url = URL.createObjectURL(blob);
              const oldPreviewUrl = previewUrlRef.current;
              previewUrlRef.current = url;
              if (oldPreviewUrl) URL.revokeObjectURL(oldPreviewUrl);
              startTransition(() => {
                setPreviewUrl(url);
                setCurrentCanvas(canvas);
                setError("");
              });
            }
          });
        }
      } catch (err) {
        if (!cancelled) {
          startTransition(() => {
            setError(err instanceof Error ? err.message : "Could not prepare print output");
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [layout, page, totalPages, format, marks, showNumbers, qrCodeEnabled, logo]);

  // 当关闭二维码时清空可能缓存的打印二维码（避免 512 题全量后台生成阻塞首屏与打印）
  useEffect(() => {
    if (!qrCodeEnabled) {
      setPrintQrData(new Map());
    }
  }, [qrCodeEnabled]);

  useEffect(() => {
    const handleBeforePrint = () => flushSync(() => setNativePrintReady(true));
    const handleAfterPrint = () => setNativePrintReady(false);
    window.addEventListener("beforeprint", handleBeforePrint);
    window.addEventListener("afterprint", handleAfterPrint);
    return () => {
      window.removeEventListener("beforeprint", handleBeforePrint);
      window.removeEventListener("afterprint", handleAfterPrint);
    };
  }, []);

  // 组件卸载时释放当前 Blob URL；替换与空状态失效由 previewUrlRef 单点管理。
  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = "";
      }
    };
  }, []);

  // 下载高清矢量 PDF
  async function downloadPdf() {
    if (!layout || !totalPages || !currentCanvas || !logo) return;
    setError("");
    setIsGeneratingPdf(true);
    try {
      const pdfBlob = await createVectorPdf(layout, format, marks, {
        showNumbers,
        qrCode: qrCodeEnabled,
        siteUrl: window.location.origin,
      });
      const url = URL.createObjectURL(pdfBlob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `wyrplay-${format}-${paper}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(
        `PDF export failed. No file was downloaded. ${err instanceof Error ? err.message : "Please try again."}`,
      );
    } finally {
      setIsGeneratingPdf(false);
    }
  }

  // 导出当前页为高清 PNG
  async function downloadPng() {
    if (!layout || !totalPages || !currentCanvas || !logo || isGeneratingPng) return;
    setError("");
    setIsGeneratingPng(true);
    try {
      const currentPageIndex = Math.min(Math.max(0, page), totalPages - 1);
      const currentPlacements = layout.pages[currentPageIndex] ?? [];
      const qrImageMap = new Map<string, HTMLImageElement>();
      const visualImageMap = new Map<string, HTMLImageElement>();

      if (format === "cards" && currentPlacements.length > 0) {
        await Promise.all(
          currentPlacements.map(async (p) => {
            const visual = getQuestionVisual(p.question.id);
            if (visual) {
              try {
                const img = await getVisualImage(visual.src);
                visualImageMap.set(p.question.id, img);
              } catch (err) {
                console.warn("Failed to load visual image for PNG", p.question.id, err);
              }
            }
          }),
        );
      }

      if (qrCodeEnabled && currentPlacements.length > 0) {
        const origin = window.location.origin;
        if (format === "sheet") {
          const pageUrl = getSheetPagePlayUrl(currentPlacements, origin);
          const img = await getQrImage(pageUrl);
          qrImageMap.set(pageUrl, img);
        } else {
          await Promise.all(
            currentPlacements.map(async (p) => {
              const cardUrl = getCardPlayUrl(p.question, origin);
              const img = await getQrImage(cardUrl);
              qrImageMap.set(cardUrl, img);
            }),
          );
        }
      }
      const canvas = renderSinglePrintPage(
        layout,
        currentPageIndex,
        format,
        marks,
        logo,
        {
          showNumbers,
          qrCode: qrCodeEnabled,
          dpi: 300,
          transparent: true,
          siteUrl: window.location.origin,
        },
        qrImageMap,
        visualImageMap,
      );
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((result) => resolve(result), "image/png"),
      );
      if (!blob) {
        setError("PNG export failed. Please try again.");
        return;
      }
      const output = await pngWithDpi(blob, 300);
      const url = URL.createObjectURL(output);
      const link = document.createElement("a");
      link.href = url;
      link.download = `wyrplay-${format}-${paper}-page-${page + 1}.png`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(`PNG export failed. ${err instanceof Error ? err.message : "Please try again."}`);
    } finally {
      setIsGeneratingPng(false);
    }
  }

  // 触发浏览器原生打印
  const handlePrint = useCallback(async () => {
    if (!layout || !totalPages || !currentCanvas || !logo) return;
    try {
      if (qrCodeEnabled && layout) {
        const origin = window.location.origin;
        const missingUrls: string[] = [];
        if (format === "sheet") {
          for (const pagePlacements of layout.pages) {
            const u = getSheetPagePlayUrl(pagePlacements, origin);
            if (!printQrData.has(u)) missingUrls.push(u);
          }
        } else {
          for (const pagePlacements of layout.pages) {
            for (const p of pagePlacements) {
              const u = getCardPlayUrl(p.question, origin);
              if (!printQrData.has(u)) missingUrls.push(u);
            }
          }
        }
        if (missingUrls.length > 0) {
          const updated = new Map(printQrData);
          await Promise.all(
            missingUrls.map(async (url) => {
              const dataUrl = await getQrDataUrl(url);
              updated.set(url, dataUrl);
            }),
          );
          flushSync(() => {
            setPrintQrData(updated);
          });
        }
      }
      flushSync(() => setNativePrintReady(true));
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      await document.fonts.ready;
      await Promise.all(
        Array.from(document.querySelectorAll<HTMLImageElement>(".print-document img")).map(
          (image) => image.decode().catch(() => {}),
        ),
      );
      window.print();
    } catch (err) {
      setNativePrintReady(false);
      setError(
        `Print preparation failed. ${err instanceof Error ? err.message : "Please try again."}`,
      );
    }
  }, [currentCanvas, format, layout, logo, printQrData, qrCodeEnabled, totalPages]);

  useEffect(() => {
    const handlePrintShortcut = (event: KeyboardEvent) => {
      if (event.repeat || event.altKey || event.shiftKey) return;
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "p") return;
      event.preventDefault();
      void handlePrint();
    };

    window.addEventListener("keydown", handlePrintShortcut, true);
    return () => window.removeEventListener("keydown", handlePrintShortcut, true);
  }, [handlePrint]);

  return (
    <div className="print-page" data-format={format}>
      <style>{`@page { size: ${paper === "a4" && format === "cards" ? "A4 landscape" : paper === "a4" ? "A4" : "letter"}; margin: 0; }`}</style>
      <PlayArtwork />
      <div className="print-workspace">
        <section className="print-editor">
          <Link className="print-back" href="/find-questions?restore=1">
            ← Back to questions
          </Link>
          <h1>
            Print <span className="word-rather">Cards</span> & Sheets
          </h1>
          <p className="print-lead">
            Turn your favorite Would You Rather questions into printable games and handouts.
          </p>
          <div className="print-pool">
            <span>
              <strong>{pool.length}</strong>{" "}
              {useRequestedSet
                ? "questions from your selected set"
                : "questions in this generated set"}
            </span>
            {useRequestedSet ? (
              <button
                type="button"
                onClick={() => {
                  setUseRequestedSet(false);
                  setQuestionCount(null);
                  setQuestionCountInput(generatedPool.length ? String(generatedPool.length) : "");
                  setPage(0);
                }}
              >
                Choose a different set
              </button>
            ) : (
              <Link href="/find-questions?restore=1">Advanced finder</Link>
            )}
          </div>

          <div className="question-source-settings">
            <h2>Choose Questions</h2>
            <p className="question-source-lead">
              Build a printable set here, or use Find Questions when you want keyword search and
              hand-picked questions.
            </p>
            {useRequestedSet ? (
              <div className="requested-set-note">
                <strong>Using your exact Finder selection.</strong>
                <span>
                  Your selected question IDs stay unchanged until you choose a different set.
                </span>
              </div>
            ) : (
              <>
                <div className="print-filter-grid">
                  <label>
                    Theme
                    <select
                      value={questionCriteriaDraft.collection ?? ""}
                      onChange={(event) => {
                        const value = event.target.value as FeaturedCollectionKey | "";
                        setQuestionCriteriaDraft((current) =>
                          value
                            ? { ...current, collection: value }
                            : {
                                ...(current.age ? { age: current.age } : {}),
                                ...(current.occasion ? { occasion: current.occasion } : {}),
                              },
                        );
                      }}
                    >
                      <option value="">All themes</option>
                      {printThemes.map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label>
                    Audience / Age
                    <select
                      value={questionCriteriaDraft.age ?? ""}
                      onChange={(event) => {
                        const value = event.target.value as FinderAge | "";
                        setQuestionCriteriaDraft((current) =>
                          value
                            ? { ...current, age: value }
                            : {
                                ...(current.collection ? { collection: current.collection } : {}),
                                ...(current.occasion ? { occasion: current.occasion } : {}),
                              },
                        );
                      }}
                    >
                      <option value="">All audiences</option>
                      {printAudiences.map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label>
                    Scenario
                    <select
                      value={questionCriteriaDraft.occasion ?? ""}
                      onChange={(event) => {
                        const value = event.target.value as Occasion | "";
                        setQuestionCriteriaDraft((current) =>
                          value
                            ? { ...current, occasion: value }
                            : {
                                ...(current.collection ? { collection: current.collection } : {}),
                                ...(current.age ? { age: current.age } : {}),
                              },
                        );
                      }}
                    >
                      <option value="">All scenarios</option>
                      {printScenarios.map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="print-filter-actions">
                  <button
                    type="button"
                    className="generate-set"
                    onClick={() => {
                      const nextLength = filterPrintQuestions(
                        questions,
                        questionCriteriaDraft,
                      ).length;
                      setQuestionCriteria(questionCriteriaDraft);
                      setQuestionCount(null);
                      setQuestionCountInput(nextLength ? String(nextLength) : "");
                      setPage(0);
                    }}
                  >
                    Generate question set
                  </button>
                  <button
                    type="button"
                    className="reset-set"
                    onClick={() => {
                      const nextLength = filterPrintQuestions(questions, {}).length;
                      setQuestionCriteriaDraft({});
                      setQuestionCriteria({});
                      setQuestionCount(null);
                      setQuestionCountInput(nextLength ? String(nextLength) : "");
                      setPage(0);
                    }}
                  >
                    Reset
                  </button>
                </div>
                <p className="print-match-count" role="status">
                  {generatedPool.length} approved questions match the current generated set.
                </p>
              </>
            )}
          </div>

          <div className="format-settings">
            <h2>Select Format</h2>
            <div className="format-options">
              <button
                type="button"
                aria-pressed={format === "cards"}
                onClick={() => handleFormatChange("cards")}
              >
                <span className="format-radio">{format === "cards" ? "●" : "○"}</span>
                <div className="format-illustration cards">
                  <img src="/play-art/logo.png" alt="" />
                  <span>Cut-out cards</span>
                </div>
                <h3>Cut-out Cards</h3>
                <p>Individual game cards with Option A and Option B prompts, ready to cut.</p>
              </button>

              <button
                type="button"
                aria-pressed={format === "sheet"}
                onClick={() => handleFormatChange("sheet")}
              >
                <span className="format-radio">{format === "sheet" ? "●" : "○"}</span>
                <div className="format-illustration sheet">
                  <img src="/play-art/logo.png" alt="" />
                  <span>Question sheet</span>
                </div>
                <h3>Question Sheet</h3>
                <p>Compact checklist layout with both options side by side for quick voting.</p>
              </button>
            </div>
          </div>

          <div className="print-settings">
            <label className="question-count">
              Number of questions
              <input
                type="number"
                min={1}
                max={availablePool.length || 1}
                disabled={!availablePool.length}
                value={questionCountInput}
                onChange={(event) => {
                  const raw = event.target.value;
                  setQuestionCountInput(raw);
                  if (raw.trim() === "") return;
                  const value = Number.parseInt(raw, 10);
                  if (
                    /^\d+$/.test(raw.trim()) &&
                    Number.isInteger(value) &&
                    value >= 1 &&
                    value <= availablePool.length
                  ) {
                    setQuestionCount(value);
                    setPage(0);
                  }
                }}
                onBlur={() => {
                  if (!availablePool.length) {
                    setQuestionCountInput("");
                    return;
                  }
                  const trimmed = questionCountInput.trim();
                  if (trimmed === "") {
                    const effective = Math.min(
                      questionCount ?? availablePool.length,
                      availablePool.length,
                    );
                    setQuestionCountInput(String(effective));
                    return;
                  }
                  const parsed = Number.parseInt(trimmed, 10);
                  if (Number.isInteger(parsed)) {
                    const clamped = Math.min(Math.max(parsed, 1), availablePool.length);
                    setQuestionCount(clamped);
                    setQuestionCountInput(String(clamped));
                    setPage(0);
                  } else {
                    const effective = Math.min(
                      questionCount ?? availablePool.length,
                      availablePool.length,
                    );
                    setQuestionCountInput(String(effective));
                  }
                }}
              />
            </label>
            <h2>Page Settings</h2>
            <div className="settings-fields">
              <fieldset>
                <legend>Paper Size</legend>
                <label>
                  <input
                    type="radio"
                    name="paper"
                    value="letter"
                    checked={paper === "letter"}
                    onChange={() => handlePaperChange("letter")}
                  />
                  US Letter (8.5 × 11 in)
                </label>
                <label>
                  <input
                    type="radio"
                    name="paper"
                    value="a4"
                    checked={paper === "a4"}
                    onChange={() => handlePaperChange("a4")}
                  />
                  A4 (210 × 297 mm)
                </label>
              </fieldset>

              <div className="settings-row">
                <label>
                  <strong>Maximum Items Per Page</strong>
                  <select
                    className="settings-select"
                    value={itemsPerPage}
                    onChange={(e) => {
                      setItemsPerPage(Number(e.target.value));
                      setPage(0);
                    }}
                  >
                    {format === "cards" ? (
                      <>
                        <option value={2}>2 cards per page</option>
                        <option value={4}>4 cards per page (A4 2×2 Default)</option>
                        {paper === "letter" && (
                          <option value={6}>6 cards per page (Letter Default)</option>
                        )}
                      </>
                    ) : (
                      <>
                        <option value={0}>Auto (Fill Page)</option>
                        <option value={10}>10 questions</option>
                        <option value={6}>6 questions</option>
                      </>
                    )}
                  </select>
                </label>

                <label className="toggle-setting">
                  <input
                    type="checkbox"
                    checked={showNumbers}
                    onChange={(e) => setShowNumbers(e.target.checked)}
                  />
                  Show Question Numbers
                </label>

                <label className="toggle-setting">
                  <input
                    type="checkbox"
                    checked={qrCodeEnabled}
                    onChange={(e) => setQrCodeEnabled(e.target.checked)}
                  />
                  Include QR Code
                </label>
              </div>

              <small>Long questions may require fewer items to keep all text on the page.</small>
              <div className="marks-setting">
                <label>
                  <input
                    type="checkbox"
                    role="switch"
                    checked={marks}
                    onChange={(e) => setMarks(e.target.checked)}
                  />
                  <span>{format === "cards" ? "Cut Lines" : "A / B Circles"}</span>
                </label>
                <small>
                  {format === "cards"
                    ? "Dotted guide lines and scissor marks to make cutting easier."
                    : "Choice bubbles on each row for participants to mark their answers."}
                </small>
              </div>
            </div>
          </div>
        </section>

        <section className="print-preview">
          <header>
            <div>
              <h2>{format === "cards" ? "Cut-out Cards" : "Question Sheet"}</h2>
              <p>
                {pool.length} questions
                {totalPages ? ` • Page ${page + 1} of ${totalPages}` : ""}
              </p>
            </div>
            {totalPages > 1 && (
              <div className="preview-pages">
                <button
                  type="button"
                  aria-label="Previous page"
                  disabled={page === 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                >
                  ‹
                </button>
                <span>
                  {page + 1} / {totalPages}
                </span>
                <button
                  type="button"
                  aria-label="Next page"
                  disabled={page >= totalPages - 1}
                  onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                >
                  ›
                </button>
              </div>
            )}
          </header>

          <div className="preview-paper-viewport" ref={viewportRef}>
            {previewUrl && layout && totalPages > 0 ? (
              <img
                className="preview-paper"
                src={previewUrl}
                alt={`Print preview page ${page + 1}`}
                style={
                  layout
                    ? {
                        width:
                          (Math.max(
                            0.001,
                            Math.min(
                              previewSize.width / layout.width,
                              previewSize.height / layout.height,
                            ),
                          ) *
                            layout.width *
                            zoom) /
                          100,
                      }
                    : undefined
                }
              />
            ) : (
              <p role="status">
                {error
                  ? error
                  : pool.length > 0
                    ? "Preparing print preview…"
                    : "No approved questions in this set."}
              </p>
            )}
          </div>

          {error && <p role="alert">{error}</p>}
          <footer>
            <label>
              Zoom: {zoom}%
              <input
                type="range"
                min="50"
                max="150"
                step="10"
                value={zoom}
                onChange={(e) => setZoom(Number(e.target.value))}
              />
            </label>
            <button
              type="button"
              onClick={() => void handlePrint()}
              disabled={!totalPages || !currentCanvas || !logo}
            >
              <FinderIcon name="print" size={20} /> Print
            </button>
            <button
              type="button"
              onClick={() => void downloadPng()}
              disabled={!totalPages || !currentCanvas || !logo || isGeneratingPng}
            >
              {isGeneratingPng ? "Generating PNG…" : "PNG"}
            </button>
            <button
              type="button"
              className="download-pdf"
              onClick={() => void downloadPdf()}
              disabled={!totalPages || !currentCanvas || !logo || isGeneratingPdf}
            >
              {isGeneratingPdf ? "Generating PDF…" : "Download PDF"}
            </button>
          </footer>
        </section>
      </div>

      {/* 浏览器真实打印 HTML/CSS 矢量 DOM */}
      {layout && nativePrintReady && (
        <div className="print-document" aria-hidden="true">
          {layout.pages.map((placements, pIdx) => (
            <div
              key={pIdx}
              className="print-page-sheet"
              style={{
                width: `${layout.width}pt`,
                height: `${layout.height}pt`,
                padding: "30pt",
              }}
            >
              {format === "sheet" && (
                <div
                  style={{ display: "flex", justifyContent: "space-between", marginBottom: "20pt" }}
                >
                  <div>
                    <img src="/play-art/logo.png" alt="" style={{ height: "35pt" }} />
                    <h2 style={{ fontFamily: "PlayHand", fontSize: "22pt", margin: "8pt 0 0" }}>
                      Would You Rather?
                    </h2>
                  </div>
                  {qrCodeEnabled &&
                    (() => {
                      const pagePlayUrl =
                        typeof window !== "undefined"
                          ? getSheetPagePlayUrl(placements, window.location.origin)
                          : getSheetPagePlayUrl(placements);
                      const qrSrc =
                        printQrData.get(pagePlayUrl) ?? getSyncQrSvgDataUrl(pagePlayUrl);
                      return (
                        <div style={{ textAlign: "right" }}>
                          {qrSrc ? (
                            <img
                              src={qrSrc}
                              data-play-url={pagePlayUrl}
                              alt="Play this set QR code"
                              style={{
                                width: `${PRINT_QR_CONFIG.sheet.sizePt}pt`,
                                height: `${PRINT_QR_CONFIG.sheet.sizePt}pt`,
                                display: "block",
                                marginLeft: "auto",
                              }}
                            />
                          ) : null}
                          <span
                            style={{
                              fontSize: "8pt",
                              color: "#666",
                              display: "block",
                              textAlign: "center",
                              width: `${PRINT_QR_CONFIG.sheet.sizePt}pt`,
                              marginLeft: "auto",
                              marginTop: "2pt",
                            }}
                          >
                            Play Online
                          </span>
                        </div>
                      );
                    })()}
                </div>
              )}
              {placements.map((p) => (
                <div
                  key={p.number}
                  style={{
                    position: "absolute",
                    left: `${p.x}pt`,
                    top: `${p.y}pt`,
                    width: `${p.width}pt`,
                    height: `${p.height}pt`,
                  }}
                >
                  {format === "cards" ? (
                    <div
                      style={{
                        boxSizing: "border-box",
                        width: "100%",
                        height: "100%",
                        border: marks ? "1pt dashed #aaa" : "none",
                        padding: "16pt",
                        display: "flex",
                        flexDirection: "column",
                      }}
                    >
                      {qrCodeEnabled &&
                        (() => {
                          const cardPlayUrl =
                            typeof window !== "undefined"
                              ? getCardPlayUrl(p.question, window.location.origin)
                              : getCardPlayUrl(p.question);
                          const qrSrc =
                            printQrData.get(cardPlayUrl) ?? getSyncQrSvgDataUrl(cardPlayUrl);
                          return qrSrc ? (
                            <img
                              src={qrSrc}
                              data-play-url={cardPlayUrl}
                              alt="Play this set QR code"
                              style={{
                                position: "absolute",
                                right: "10pt",
                                top: "8pt",
                                width: `${PRINT_QR_CONFIG.cards.sizePt}pt`,
                                height: `${PRINT_QR_CONFIG.cards.sizePt}pt`,
                              }}
                            />
                          ) : null;
                        })()}
                      {(() => {
                        const visualAsset = getQuestionVisual(p.question.id);
                        if (visualAsset) {
                          const g = getPrintVisualGeometry(p);
                          return (
                            <>
                              <img
                                src="/play-art/logo.png"
                                alt=""
                                style={{
                                  position: "absolute",
                                  left: `${p.width / 2 - 28}pt`,
                                  top: "8pt",
                                  width: "56pt",
                                  height: "18pt",
                                }}
                              />
                              <h3
                                style={{
                                  position: "absolute",
                                  top: "24pt",
                                  left: 0,
                                  width: "100%",
                                  textAlign: "center",
                                  fontFamily: "PlayHand, Arial, sans-serif",
                                  fontSize: "19pt",
                                  lineHeight: "19pt",
                                  margin: 0,
                                }}
                              >
                                Would you rather
                              </h3>
                              {showNumbers && (
                                <span
                                  style={{
                                    position: "absolute",
                                    top: "11pt",
                                    left: "12pt",
                                    fontSize: "9pt",
                                    color: "#9ba3af",
                                  }}
                                >
                                  #{p.number}
                                </span>
                              )}
                              {(["A", "B"] as const).map((option) => {
                                const x = (option === "A" ? g.xA : g.xB) - p.x;
                                const lines = option === "A" ? g.linesA : g.linesB;
                                const captionX = (option === "A" ? g.captionXA : g.captionXB) - p.x;
                                return (
                                  <div key={option}>
                                    <div
                                      style={{
                                        position: "absolute",
                                        left: `${x}pt`,
                                        top: `${g.y - p.y}pt`,
                                        width: `${g.size}pt`,
                                        height: `${g.size}pt`,
                                        overflow: "hidden",
                                        outline: "0.8pt solid #cbd5e1",
                                      }}
                                    >
                                      <img
                                        crossOrigin="anonymous"
                                        src={visualAsset.src}
                                        alt=""
                                        loading="eager"
                                        style={{
                                          position: "absolute",
                                          top: 0,
                                          left: option === "A" ? 0 : "-100%",
                                          width: "200%",
                                          height: "100%",
                                          maxWidth: "none",
                                          objectFit: "fill",
                                        }}
                                      />
                                    </div>
                                    <p
                                      style={{
                                        position: "absolute",
                                        left: `${captionX}pt`,
                                        top: `${g.captionY - p.y}pt`,
                                        width: `${g.captionWidth}pt`,
                                        height: `${g.captionHeight}pt`,
                                        padding: "4pt 8pt",
                                        margin: 0,
                                        fontFamily: "PlayBody, Arial, sans-serif",
                                        fontSize: `${g.fontSize}pt`,
                                        lineHeight: `${g.lineHeight}pt`,
                                        textAlign: "center",
                                        color: "#090e20",
                                        background: option === "A" ? "#ffdeeb" : "#cceeff",
                                      }}
                                    >
                                      {lines.map((line, index) => (
                                        <span
                                          key={index}
                                          style={{ display: "block", whiteSpace: "pre" }}
                                        >
                                          {line}
                                          {index < lines.length - 1 ? " " : ""}
                                        </span>
                                      ))}
                                    </p>
                                  </div>
                                );
                              })}
                            </>
                          );
                        }

                        return (
                          <>
                            <div style={{ textAlign: "center", marginBottom: "12pt" }}>
                              <img src="/play-art/logo.png" alt="" style={{ height: "20pt" }} />
                              <h3
                                style={{
                                  fontFamily: "PlayHand",
                                  fontSize: "16pt",
                                  margin: "4pt 0 0",
                                }}
                              >
                                Would you rather
                              </h3>
                              {showNumbers && (
                                <span style={{ fontSize: "9pt", color: "#888", display: "block" }}>
                                  #{p.number}
                                </span>
                              )}
                            </div>
                            <div style={{ display: "flex", gap: "10pt", marginBottom: "10pt" }}>
                              <span
                                style={{
                                  background: "#ff3457",
                                  color: "white",
                                  borderRadius: "50%",
                                  width: "18pt",
                                  height: "18pt",
                                  display: "inline-grid",
                                  placeItems: "center",
                                  fontSize: "10pt",
                                  fontWeight: 700,
                                  flexShrink: 0,
                                }}
                              >
                                A
                              </span>
                              <p style={{ margin: 0, fontSize: "11pt", lineHeight: 1.3 }}>
                                {p.question.optionA}
                              </p>
                            </div>
                            <div style={{ display: "flex", gap: "10pt" }}>
                              <span
                                style={{
                                  background: "#008cff",
                                  color: "white",
                                  borderRadius: "50%",
                                  width: "18pt",
                                  height: "18pt",
                                  display: "inline-grid",
                                  placeItems: "center",
                                  fontSize: "10pt",
                                  fontWeight: 700,
                                  flexShrink: 0,
                                }}
                              >
                                B
                              </span>
                              <p style={{ margin: 0, fontSize: "11pt", lineHeight: 1.3 }}>
                                {p.question.optionB}
                              </p>
                            </div>
                          </>
                        );
                      })()}
                    </div>
                  ) : (
                    (() => {
                      const row = getPrintSheetRowContent(p.question);
                      return (
                        <div
                          style={{
                            display: "flex",
                            alignItems: "flex-start",
                            height: "100%",
                            borderBottom: "1pt solid #eee",
                            paddingBottom: "4pt",
                          }}
                        >
                          {showNumbers && (
                            <strong style={{ width: "32pt", fontSize: "11pt", flexShrink: 0 }}>
                              {String(p.number).padStart(2, "0")}
                            </strong>
                          )}
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <p style={{ margin: 0, fontSize: "11pt", lineHeight: 1.25 }}>
                              {row.question}
                            </p>
                            <div
                              style={{
                                display: "grid",
                                gridTemplateColumns: "1fr 1fr",
                                gap: "12pt",
                                marginTop: "4pt",
                              }}
                            >
                              <p style={{ margin: 0, fontSize: "10pt", lineHeight: 1.25 }}>
                                {row.optionA}
                              </p>
                              <p style={{ margin: 0, fontSize: "10pt", lineHeight: 1.25 }}>
                                {row.optionB}
                              </p>
                            </div>
                          </div>
                          {marks && (
                            <div
                              style={{
                                display: "flex",
                                gap: "16pt",
                                paddingLeft: "10pt",
                                paddingTop: "1pt",
                                flexShrink: 0,
                              }}
                            >
                              {(["A", "B"] as const).map((option) => (
                                <span
                                  key={option}
                                  style={{
                                    border: "1pt solid #a9b8cf",
                                    borderRadius: "50%",
                                    width: "14pt",
                                    height: "14pt",
                                    display: "inline-flex",
                                    alignItems: "center",
                                    justifyContent: "center",
                                    fontSize: "8pt",
                                    fontWeight: 700,
                                    color: "#090e20",
                                    lineHeight: 1,
                                  }}
                                >
                                  {option}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })()
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function PrintPageFallback() {
  return (
    <div className="print-page">
      <PlayArtwork />
      <div className="print-workspace" aria-busy="true">
        <section className="print-editor">
          <Link className="print-back" href="/find-questions?restore=1">
            ← Back to questions
          </Link>
          <h1>
            Print <span className="word-rather">Cards</span> & Sheets
          </h1>
          <p className="print-lead">
            Turn your favorite Would You Rather questions into printable games and handouts.
          </p>
          <div className="print-pool">
            <span>Loading printable questions and layout…</span>
          </div>
        </section>
        <section className="print-preview" aria-busy="true">
          <div
            className="print-preview-viewport"
            style={{
              minHeight: 600,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <span className="text-sm font-medium text-muted">Preparing print layout…</span>
          </div>
        </section>
      </div>
    </div>
  );
}

export function PrintPage({
  questions,
  authEnabled,
}: {
  readonly questions: readonly Question[];
  readonly authEnabled: boolean;
}) {
  return (
    <Suspense fallback={<PrintPageFallback />}>
      <PrintPageContent questions={questions} authEnabled={authEnabled} />
    </Suspense>
  );
}
