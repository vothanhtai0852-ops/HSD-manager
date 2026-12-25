"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  normalizeVietnamDateInput,
  parseVietnamDateInput,
} from "@/lib/date-utils";
import {
  calculateExpiryPercent,
  calculateThresholdDate,
  getVietnamToday,
} from "@/lib/product-status";
import LucianCalendarPicker from "./LucianCalendarPicker";

function isoToDisplay(iso: string | null): string {
  if (!iso) return "-";
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : iso;
}

function daysBetween(startIso: string, endIso: string): number | null {
  const s = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startIso);
  const e = /^(\d{4})-(\d{2})-(\d{2})$/.exec(endIso);
  if (!s || !e) return null;
  const startUtc = Date.UTC(Number(s[1]), Number(s[2]) - 1, Number(s[3]));
  const endUtc = Date.UTC(Number(e[1]), Number(e[2]) - 1, Number(e[3]));
  return Math.round((endUtc - startUtc) / 86_400_000);
}

type DateFieldProps = {
  id: string;
  label: string;
  value: string;
  todayIso: string;
  isOpen: boolean;
  onToggleOpen: () => void;
  onClose: () => void;
  onChange: (next: string) => void;
  placeholder?: string;
};

function DateField({
  id,
  label,
  value,
  todayIso,
  isOpen,
  onToggleOpen,
  onClose,
  onChange,
  placeholder = "VD: 12092026 hoặc 12/09/2026",
}: DateFieldProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const parsed = parseVietnamDateInput(value);

  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        onClose();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [isOpen, onClose]);

  return (
    <div ref={wrapRef} className="u431-field">
      <label htmlFor={id} className="u431-label">
        {label}
      </label>
      <div className="u431-input-wrap">
        <input
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onBlur={() => {
            if (value.trim()) {
              onChange(normalizeVietnamDateInput(value));
            }
          }}
          placeholder={placeholder}
          className="u431-input"
        />
        <button
          type="button"
          onClick={onToggleOpen}
          aria-expanded={isOpen}
          aria-label={`Mở lịch chọn ${label}`}
          title={`Chọn ${label} từ lịch`}
          className={`u431-cal-btn${isOpen ? " is-active" : ""}`}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="3" y="4" width="18" height="18" rx="2.5" />
            <path d="M16 2v4M8 2v4M3 10h18" />
          </svg>
        </button>
      </div>

      {isOpen && (
        <div className="u431-popover">
          <LucianCalendarPicker
            selectedIso={parsed?.iso ?? null}
            todayIso={todayIso}
            onSelect={(iso) => onChange(isoToDisplay(iso))}
            onClose={onClose}
          />
        </div>
      )}

      {value.trim() && !parsed && (
        <p className="u431-err">Ngày chưa hợp lệ (DD/MM/YYYY hoặc DDMMYYYY).</p>
      )}
    </div>
  );
}

export default function DateCalculatorClient() {
  const todayIso = useMemo(() => getVietnamToday(), []);
  const defaultToday = useMemo(() => isoToDisplay(todayIso), [todayIso]);

  const [manufactureInput, setManufactureInput] = useState("");
  const [expiryInput, setExpiryInput] = useState("");
  const [referenceInput, setReferenceInput] = useState(defaultToday);
  const [thresholdInput, setThresholdInput] = useState("31");
  const [openField, setOpenField] = useState<"nsx" | "hsd" | "ref" | null>(null);

  const result = useMemo(() => {
    const nsx = parseVietnamDateInput(manufactureInput);
    const hsd = parseVietnamDateInput(expiryInput);
    const refDate = parseVietnamDateInput(referenceInput);

    if (!nsx || !hsd) {
      return { ready: false as const, error: "" };
    }

    if (!refDate) {
      return { ready: false as const, error: "Ngày mốc tính không hợp lệ." };
    }

    const totalDays = daysBetween(nsx.iso, hsd.iso);
    if (totalDays === null || totalDays <= 0) {
      return { ready: false as const, error: "HSD phải sau NSX ít nhất 1 ngày." };
    }

    const parsedThreshold = Number(thresholdInput);
    const thresholdPercent =
      Number.isFinite(parsedThreshold) &&
      parsedThreshold >= 0 &&
      parsedThreshold <= 100
        ? parsedThreshold
        : 31;

    const remainingDays = daysBetween(refDate.iso, hsd.iso) ?? 0;
    const percentRemaining = calculateExpiryPercent(
      nsx.iso,
      hsd.iso,
      refDate.iso
    );
    const thresholdDateIso = calculateThresholdDate(
      nsx.iso,
      hsd.iso,
      thresholdPercent
    );

    const isExpired = remainingDays <= 0;
    const isWarning =
      !isExpired &&
      percentRemaining !== null &&
      percentRemaining <= thresholdPercent;

    return {
      ready: true as const,
      nsxDisplay: nsx.display,
      hsdDisplay: hsd.display,
      refDisplay: refDate.display,
      totalDays,
      remainingDays,
      percentRemaining: percentRemaining ?? 0,
      thresholdPercent,
      thresholdDateDisplay: isoToDisplay(thresholdDateIso),
      status: isExpired
        ? ("EXPIRED" as const)
        : isWarning
          ? ("WARNING" as const)
          : ("NORMAL" as const),
    };
  }, [manufactureInput, expiryInput, referenceInput, thresholdInput]);

  function handleReset() {
    setManufactureInput("");
    setExpiryInput("");
    setReferenceInput(isoToDisplay(getVietnamToday()));
    setThresholdInput("31");
    setOpenField(null);
  }

  return (
    <div className="ux dc-shell">
      <style>{`
        .dc-shell{
          --ux-page:#F4F2EE;
          --ux-surface:#FFFFFF;
          --ux-surface-2:#F5F3EF;
          --ux-surface-3:#EAE7E1;
          --ux-ink:#16151B;
          --ux-ink-2:#57535F;
          --ux-ink-3:#8E8A97;
          --ux-line:rgba(22,21,27,.09);
          --ux-line-2:rgba(22,21,27,.15);
          --ux-accent:#D71920;
          --ux-accent-soft:rgba(215,25,32,.1);
          --ux-accent-ink:#FFFFFF;
          --ux-mint:#119C72;
          --ux-warn:#D6731E;
          --ux-danger:#D93A55;
          --ux-shadow:rgba(40,30,80,.12);
          --ux-shadow-strong:rgba(40,30,80,.26);
          --ux-ease:cubic-bezier(.2,.8,.2,1);
          display:grid;
          gap:18px;
        }
        .dc-card{
          background:var(--ux-surface);
          border:1px solid var(--ux-line);
          border-radius:22px;
          padding:20px;
          box-shadow:0 16px 40px -28px var(--ux-shadow-strong);
        }
        .dc-top{
          display:flex;
          flex-wrap:wrap;
          align-items:center;
          justify-content:space-between;
          gap:12px;
          margin-bottom:18px;
        }
        .dc-title{
          margin:0;
          font-size:20px;
          font-weight:800;
          letter-spacing:-.02em;
          color:var(--ux-ink);
        }
        .dc-actions{
          display:flex;
          flex-wrap:wrap;
          align-items:center;
          gap:8px;
        }
        .dc-chip{
          border:1px solid var(--ux-line-2);
          background:var(--ux-surface-2);
          color:var(--ux-ink-2);
          border-radius:999px;
          padding:6px 12px;
          font-size:12px;
          font-weight:700;
          transition:transform .15s var(--ux-ease),background-color .15s,color .15s,border-color .15s;
        }
        .dc-chip:hover{
          background:var(--ux-surface-3);
          color:var(--ux-ink);
        }
        .dc-chip:active{transform:scale(.96)}
        .dc-chip.is-reset{
          background:#fff;
          color:var(--ux-ink);
        }
        .dc-grid{
          display:grid;
          grid-template-columns:repeat(1,minmax(0,1fr));
          gap:16px;
        }
        @media(min-width:768px){
          .dc-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
        }
        .u431-field{position:relative;display:flex;flex-direction:column;gap:6px}
        .u431-label{font-size:13px;font-weight:700;color:var(--ux-ink)}
        .u431-input-wrap{position:relative;display:flex;align-items:center}
        .u431-input{
          width:100%;
          height:46px;
          border-radius:14px;
          border:1.5px solid var(--ux-line-2);
          background:var(--ux-surface-2);
          padding:0 48px 0 14px;
          font-size:14px;
          font-weight:600;
          font-variant-numeric:tabular-nums;
          color:var(--ux-ink);
          transition:border-color .15s,background-color .15s,box-shadow .15s;
        }
        .u431-input::placeholder{font-weight:400;color:var(--ux-ink-3)}
        .u431-input:focus{
          outline:none;
          background:#fff;
          border-color:var(--ux-accent);
          box-shadow:0 0 0 3px var(--ux-accent-soft);
        }
        .u431-cal-btn{
          position:absolute;
          right:6px;
          width:34px;
          height:34px;
          border:0;
          border-radius:10px;
          display:grid;
          place-items:center;
          background:transparent;
          color:var(--ux-ink-2);
          transition:background-color .15s,color .15s,transform .15s var(--ux-ease);
        }
        .u431-cal-btn:hover,.u431-cal-btn.is-active{
          background:var(--ux-accent-soft);
          color:var(--ux-accent);
        }
        .u431-cal-btn:active{transform:scale(.92)}
        .u431-cal-btn svg{width:18px;height:18px}
        .u431-popover{
          position:absolute;
          top:calc(100% + 8px);
          right:0;
          z-index:40;
          animation:dc-pop .22s cubic-bezier(.2,.8,.2,1);
        }
        @keyframes dc-pop{
          from{opacity:0;transform:translateY(-6px) scale(.97)}
          to{opacity:1;transform:translateY(0) scale(1)}
        }
        .u431-err{margin:2px 0 0;font-size:12px;font-weight:600;color:var(--ux-danger)}

        /* Lucian UX/UI Prompt #431 Calendar Styles */
        .u431-c{
          width:300px;
          padding:12px 12px 10px;
          border-radius:20px;
          background:var(--ux-surface);
          box-shadow:0 0 0 1px var(--ux-line-2),0 24px 48px -20px var(--ux-shadow-strong);
        }
        .u431-hd{display:flex;align-items:center;height:34px;padding:0 2px 0 8px;gap:2px}
        .u431-hd b{flex:1;font-size:15px;font-weight:700;letter-spacing:-.02em;font-variant-numeric:tabular-nums;color:var(--ux-ink)}
        .u431-nav{
          width:28px;height:28px;padding:0;border:0;border-radius:9px;
          display:grid;place-items:center;background:none;color:var(--ux-ink-2);
          transition:background-color .15s,color .15s,transform .35s cubic-bezier(.34,1.7,.5,1);
        }
        .u431-nav:hover{background:var(--ux-surface-2);color:var(--ux-ink)}
        .u431-nav:active{transform:scale(.86)}
        .u431-nav svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}
        .u431-wk,.u431-g{display:grid;grid-template-columns:repeat(7,1fr)}
        .u431-wk{margin-top:4px}
        .u431-wk span{height:24px;display:grid;place-items:center;font-size:11px;font-weight:700;color:var(--ux-ink-3)}
        .u431-gw{position:relative;overflow:hidden}
        .u431-g{position:relative;grid-template-rows:repeat(6,34px)}
        .u431-g.is-l{animation:u431-l .38s cubic-bezier(.25,1,.4,1)}
        .u431-g.is-r{animation:u431-r .38s cubic-bezier(.25,1,.4,1)}
        @keyframes u431-l{from{opacity:0;transform:translateX(36px)}}
        @keyframes u431-r{from{opacity:0;transform:translateX(-36px)}}
        .u431-sel{
          position:absolute;left:0;top:0;width:32px;height:32px;border-radius:50%;
          background:var(--ux-accent);
          box-shadow:0 6px 14px -6px var(--ux-accent);
          transform:translate(var(--sx,0px),var(--sy,0px)) scale(var(--ss,0));
          transition:transform .45s cubic-bezier(.3,1.45,.5,1);
          pointer-events:none;
        }
        .u431-d{
          position:relative;z-index:1;justify-self:center;align-self:center;
          width:32px;height:32px;padding:0;border:0;border-radius:50%;
          background:none;font-size:13px;font-weight:500;font-variant-numeric:tabular-nums;
          color:var(--ux-ink);
          transition:color .18s var(--ux-ease),background-color .15s;
        }
        .u431-d:hover:not([aria-selected="true"]){background:rgba(22,21,27,.07)}
        .u431-d[aria-selected="true"]{color:var(--ux-accent-ink);font-weight:700}
        .u431-d[aria-current="date"]{font-weight:700;color:var(--ux-accent)}
        .u431-d[aria-current="date"]::after{
          content:"";position:absolute;left:50%;bottom:3px;width:4px;height:4px;
          margin-left:-2px;border-radius:50%;background:currentColor;
        }
        .u431-d[aria-current="date"][aria-selected="true"]{color:var(--ux-accent-ink)}
        .u431-ft{
          display:flex;align-items:center;justify-content:space-between;
          margin-top:8px;padding-top:8px;border-top:1px solid var(--ux-line);
        }
        .u431-today-btn,.u431-close-btn{
          border:0;background:none;padding:5px 10px;border-radius:8px;
          font-size:12px;font-weight:700;
        }
        .u431-today-btn{color:var(--ux-accent)}
        .u431-today-btn:hover{background:var(--ux-accent-soft)}
        .u431-close-btn{color:var(--ux-ink-2)}
        .u431-close-btn:hover{background:var(--ux-surface-2);color:var(--ux-ink)}

        /* Result card */
        .dc-result-head{
          display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:16px;
        }
        .dc-percent{
          font-size:clamp(40px,6vw,56px);
          font-weight:900;
          letter-spacing:-.04em;
          line-height:1;
          font-variant-numeric:tabular-nums;
        }
        .dc-badge{
          display:inline-flex;align-items:center;gap:6px;
          border-radius:999px;padding:7px 14px;font-size:13px;font-weight:800;
        }
        .dc-bar{
          margin-top:18px;height:14px;width:100%;border-radius:999px;
          background:var(--ux-surface-2);overflow:hidden;border:1px solid var(--ux-line);
        }
        .dc-bar-fill{
          height:100%;border-radius:999px;transition:width .35s cubic-bezier(.2,.8,.2,1);
        }
        .dc-metrics{
          margin-top:18px;
          display:grid;
          grid-template-columns:repeat(1,minmax(0,1fr));
          gap:12px;
        }
        @media(min-width:640px){
          .dc-metrics{grid-template-columns:repeat(3,minmax(0,1fr))}
        }
        .dc-metric{
          border-radius:16px;
          border:1px solid var(--ux-line);
          background:var(--ux-surface-2);
          padding:14px 16px;
        }
        .dc-metric-label{font-size:12px;font-weight:600;color:var(--ux-ink-2)}
        .dc-metric-val{margin-top:4px;font-size:20px;font-weight:800;color:var(--ux-ink);font-variant-numeric:tabular-nums}
        .dc-metric-sub{margin-top:2px;font-size:12px;color:var(--ux-ink-3)}
        .dc-empty{
          padding:26px 12px;
          text-align:center;
          color:var(--ux-ink-2);
          font-size:14px;
        }
      `}</style>

      <section className="dc-card">
        <div className="dc-top">
          <h2 className="dc-title">Tính nhanh % HSD</h2>
          <div className="dc-actions">
            <button type="button" className="dc-chip is-reset" onClick={handleReset}>
              Xóa nhập lại
            </button>
          </div>
        </div>

        <div className="dc-grid">
          <DateField
            id="calc-nsx"
            label="Ngày sản xuất (NSX)"
            value={manufactureInput}
            todayIso={todayIso}
            isOpen={openField === "nsx"}
            onToggleOpen={() => setOpenField((f) => (f === "nsx" ? null : "nsx"))}
            onClose={() => setOpenField(null)}
            onChange={setManufactureInput}
          />
          <DateField
            id="calc-hsd"
            label="Hạn sử dụng (HSD)"
            value={expiryInput}
            todayIso={todayIso}
            isOpen={openField === "hsd"}
            onToggleOpen={() => setOpenField((f) => (f === "hsd" ? null : "hsd"))}
            onClose={() => setOpenField(null)}
            onChange={setExpiryInput}
          />
          <DateField
            id="calc-ref"
            label="Ngày mốc tính"
            value={referenceInput}
            todayIso={todayIso}
            isOpen={openField === "ref"}
            onToggleOpen={() => setOpenField((f) => (f === "ref" ? null : "ref"))}
            onClose={() => setOpenField(null)}
            onChange={setReferenceInput}
          />
          <div className="u431-field">
            <label htmlFor="calc-threshold" className="u431-label">
              Ngưỡng cảnh báo (%)
            </label>
            <div className="u431-input-wrap">
              <input
                id="calc-threshold"
                type="number"
                min={0}
                max={100}
                step={1}
                value={thresholdInput}
                onChange={(event) => setThresholdInput(event.target.value)}
                className="u431-input"
                style={{ paddingRight: "14px" }}
              />
            </div>
          </div>
        </div>
      </section>

      <section className="dc-card">
        {!result.ready ? (
          <div className="dc-empty">
            {result.error ? (
              <strong style={{ color: "var(--ux-danger)" }}>{result.error}</strong>
            ) : (
              <span>
                Chọn hoặc nhập <strong>NSX</strong> và <strong>HSD</strong> để xem kết quả ngay.
              </span>
            )}
          </div>
        ) : (
          <div>
            <div className="dc-result-head">
              <div>
                <div style={{ fontSize: "12px", fontWeight: 700, color: "var(--ux-ink-2)", textTransform: "uppercase", letterSpacing: ".04em", marginBottom: "6px" }}>
                  Phần trăm HSD còn lại
                </div>
                <div
                  className="dc-percent"
                  style={{
                    color:
                      result.status === "EXPIRED"
                        ? "var(--ux-danger)"
                        : result.status === "WARNING"
                          ? "var(--ux-warn)"
                          : "var(--ux-mint)",
                  }}
                >
                  {result.percentRemaining.toFixed(2)}%
                </div>
              </div>

              <span
                className="dc-badge"
                style={{
                  background:
                    result.status === "EXPIRED"
                      ? "rgba(217,58,85,.12)"
                      : result.status === "WARNING"
                        ? "rgba(214,115,30,.14)"
                        : "rgba(17,156,114,.12)",
                  color:
                    result.status === "EXPIRED"
                      ? "var(--ux-danger)"
                      : result.status === "WARNING"
                        ? "var(--ux-warn)"
                        : "var(--ux-mint)",
                }}
              >
                {result.status === "EXPIRED"
                  ? "Đã hết hạn"
                  : result.status === "WARNING"
                    ? "Cảnh báo"
                    : "Bình thường"}
              </span>
            </div>

            <div className="dc-bar">
              <div
                className="dc-bar-fill"
                style={{
                  width: `${Math.max(0, Math.min(100, result.percentRemaining))}%`,
                  background:
                    result.status === "EXPIRED"
                      ? "var(--ux-danger)"
                      : result.status === "WARNING"
                        ? "var(--ux-warn)"
                        : "var(--ux-mint)",
                }}
              />
            </div>

            <div className="dc-metrics">
              <div className="dc-metric">
                <div className="dc-metric-label">Số ngày còn lại / Tổng ngày</div>
                <div className="dc-metric-val">
                  {result.remainingDays > 0 ? result.remainingDays : 0} / {result.totalDays} ngày
                </div>
                <div
                  className="dc-metric-sub"
                  style={result.remainingDays <= 0 ? { color: "var(--ux-danger)", fontWeight: 700 } : undefined}
                >
                  {result.remainingDays < 0
                    ? `Quá hạn ${Math.abs(result.remainingDays)} ngày`
                    : result.remainingDays === 0
                      ? `Hết hạn đúng ngày ${result.refDisplay}`
                      : `Còn ${result.remainingDays} ngày sử dụng`}
                </div>
              </div>

              <div className="dc-metric">
                <div className="dc-metric-label">Ngày chạm ngưỡng {result.thresholdPercent}%</div>
                <div className="dc-metric-val">{result.thresholdDateDisplay}</div>
                <div className="dc-metric-sub">
                  {result.nsxDisplay} → {result.hsdDisplay}
                </div>
              </div>

              <div className="dc-metric">
                <div className="dc-metric-label">Mốc ngày đang tính</div>
                <div className="dc-metric-val">{result.refDisplay}</div>
                <div className="dc-metric-sub">Ngưỡng cảnh báo: ≤ {result.thresholdPercent}%</div>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
