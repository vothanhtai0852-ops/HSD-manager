"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

const MONTHS_VI = [
  "Tháng 1",
  "Tháng 2",
  "Tháng 3",
  "Tháng 4",
  "Tháng 5",
  "Tháng 6",
  "Tháng 7",
  "Tháng 8",
  "Tháng 9",
  "Tháng 10",
  "Tháng 11",
  "Tháng 12",
];

const WEEKDAYS_VI = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];

function dateKey(year: number, monthIndex: number, day: number): number {
  return year * 10000 + monthIndex * 100 + day;
}

function parseIso(iso: string | null): { y: number; m: number; d: number } | null {
  if (!iso) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  return {
    y: Number(match[1]),
    m: Number(match[2]) - 1,
    d: Number(match[3]),
  };
}

function toIso(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, "0")}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

type Props = {
  selectedIso: string | null;
  todayIso: string;
  onSelect: (iso: string) => void;
  onClose: () => void;
};

/**
 * Interactive month calendar popover based on Lucian UX/UI Prompt #431
 * (spring sliding selection pill + directional month transition).
 */
export default function LucianCalendarPicker({
  selectedIso,
  todayIso,
  onSelect,
  onClose,
}: Props) {
  const today = useMemo(
    () => parseIso(todayIso) ?? { y: new Date().getFullYear(), m: new Date().getMonth(), d: new Date().getDate() },
    [todayIso]
  );
  const selected = useMemo(() => parseIso(selectedIso), [selectedIso]);

  const [view, setView] = useState<{ y: number; m: number }>(() =>
    selected ? { y: selected.y, m: selected.m } : { y: today.y, m: today.m }
  );
  const [slideDir, setSlideDir] = useState<number>(0);
  const [slideTick, setSlideTick] = useState<number>(0);

  const gridRef = useRef<HTMLDivElement>(null);
  const selRef = useRef<HTMLElement>(null);

  const cells = useMemo(() => {
    const firstWeekday = new Date(view.y, view.m, 1).getDay();
    const daysInMonth = new Date(view.y, view.m + 1, 0).getDate();
    const list: Array<number | null> = [];
    for (let i = 0; i < 42; i += 1) {
      const day = i - firstWeekday + 1;
      list.push(day >= 1 && day <= daysInMonth ? day : null);
    }
    return list;
  }, [view]);

  const selectedInView =
    selected !== null && selected.y === view.y && selected.m === view.m;

  useLayoutEffect(() => {
    const grid = gridRef.current;
    const selEl = selRef.current;
    if (!grid || !selEl) return;

    if (!selectedInView || !selected) {
      selEl.style.setProperty("--ss", "0");
      return;
    }

    const btn = grid.querySelector<HTMLButtonElement>(
      `[data-day="${selected.d}"]`
    );
    if (!btn) {
      selEl.style.setProperty("--ss", "0");
      return;
    }

    selEl.style.setProperty("--sx", `${btn.offsetLeft}px`);
    selEl.style.setProperty("--sy", `${btn.offsetTop}px`);
    selEl.style.setProperty("--ss", "1");
  }, [selected, selectedInView, view]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  function shiftMonth(delta: number) {
    const next = new Date(view.y, view.m + delta, 1);
    setSlideDir(delta);
    setSlideTick((t) => t + 1);
    setView({ y: next.getFullYear(), m: next.getMonth() });
  }

  function shiftYear(delta: number) {
    setSlideDir(delta);
    setSlideTick((t) => t + 1);
    setView((prev) => ({ y: prev.y + delta, m: prev.m }));
  }

  function handlePick(day: number) {
    const iso = toIso(view.y, view.m, day);
    onSelect(iso);
    onClose();
  }

  function handlePickToday() {
    onSelect(toIso(today.y, today.m, today.d));
    onClose();
  }

  const todayKey = dateKey(today.y, today.m, today.d);
  const selectedKey = selected
    ? dateKey(selected.y, selected.m, selected.d)
    : -1;

  return (
    <div className="u431-c" role="dialog" aria-label="Chọn ngày">
      <div className="u431-hd">
        <b aria-live="polite">
          {MONTHS_VI[view.m]} {view.y}
        </b>
        <button
          type="button"
          className="u431-nav"
          aria-label="Năm trước"
          title="Năm trước"
          onClick={() => shiftYear(-1)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="m13 6-6 6 6 6" />
            <path d="m19 6-6 6 6 6" />
          </svg>
        </button>
        <button
          type="button"
          className="u431-nav"
          aria-label="Tháng trước"
          title="Tháng trước"
          onClick={() => shiftMonth(-1)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="m14.5 6-6 6 6 6" />
          </svg>
        </button>
        <button
          type="button"
          className="u431-nav"
          aria-label="Tháng sau"
          title="Tháng sau"
          onClick={() => shiftMonth(1)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="m9.5 6 6 6-6 6" />
          </svg>
        </button>
        <button
          type="button"
          className="u431-nav"
          aria-label="Năm sau"
          title="Năm sau"
          onClick={() => shiftYear(1)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="m5 6 6 6-6 6" />
            <path d="m11 6 6 6-6 6" />
          </svg>
        </button>
      </div>

      <div className="u431-wk" aria-hidden="true">
        {WEEKDAYS_VI.map((day) => (
          <span key={day}>{day}</span>
        ))}
      </div>

      <div className="u431-gw">
        <i ref={selRef} className="u431-sel" aria-hidden="true" />
        <div
          key={slideTick}
          ref={gridRef}
          className={`u431-g${slideDir > 0 ? " is-l" : slideDir < 0 ? " is-r" : ""}`}
          role="grid"
          aria-label="Lịch ngày"
        >
          {cells.map((day, idx) => {
            if (day === null) {
              return <span key={`empty-${idx}`} role="gridcell" />;
            }
            const cellKey = dateKey(view.y, view.m, day);
            const isToday = cellKey === todayKey;
            const isSelected = cellKey === selectedKey;
            return (
              <button
                key={day}
                type="button"
                role="gridcell"
                className="u431-d"
                data-day={day}
                aria-selected={isSelected}
                aria-current={isToday ? "date" : undefined}
                onClick={() => handlePick(day)}
              >
                {day}
              </button>
            );
          })}
        </div>
      </div>

      <div className="u431-ft">
        <button type="button" className="u431-today-btn" onClick={handlePickToday}>
          Hôm nay
        </button>
        <button type="button" className="u431-close-btn" onClick={onClose}>
          Đóng
        </button>
      </div>
    </div>
  );
}
