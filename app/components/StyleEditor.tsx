import { useState, useSyncExternalStore, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import {
  PALETTES,
  PART_COLOR_RESET,
  type WidgetSettings,
} from "../lib/offers";

type ColorKey = {
  [K in keyof WidgetSettings]: WidgetSettings[K] extends string ? K : never;
}[keyof WidgetSettings];

type PartId =
  | "heading"
  | "card"
  | "hover"
  | "selected"
  | "title"
  | "tag"
  | "subtitle"
  | "price"
  | "compare"
  | "badge"
  | "text"
  | "stock";

interface PartField {
  key: ColorKey;
  label: string;
  /** Empty means "same as the main text colour" (or a faint grey outline). */
  optional?: boolean;
}

const PARTS: { id: PartId; label: string; fields: PartField[] }[] = [
  { id: "heading", label: "Heading", fields: [{ key: "headingColor", label: "Text", optional: true }] },
  {
    id: "card",
    label: "Card",
    fields: [
      { key: "backgroundColor", label: "Background" },
      { key: "borderColor", label: "Outline", optional: true },
    ],
  },
  {
    id: "hover",
    label: "Card on mouseover",
    fields: [
      { key: "hoverBackgroundColor", label: "Background", optional: true },
      { key: "hoverBorderColor", label: "Outline", optional: true },
      { key: "hoverTextColor", label: "Text", optional: true },
    ],
  },
  {
    id: "selected",
    label: "Selected card",
    fields: [
      { key: "selectedBackgroundColor", label: "Background" },
      { key: "accentColor", label: "Border and radio button" },
    ],
  },
  { id: "title", label: "Title", fields: [{ key: "titleColor", label: "Text", optional: true }] },
  {
    id: "tag",
    label: "Discount tag",
    fields: [
      { key: "tagColor", label: "Background" },
      { key: "tagTextColor", label: "Text" },
    ],
  },
  { id: "subtitle", label: "Subtitle", fields: [{ key: "subtitleColor", label: "Text", optional: true }] },
  { id: "price", label: "Price", fields: [{ key: "priceColor", label: "Text", optional: true }] },
  { id: "compare", label: "Was price", fields: [{ key: "compareColor", label: "Text", optional: true }] },
  {
    id: "badge",
    label: "Ribbon",
    fields: [
      { key: "badgeColor", label: "Background" },
      { key: "badgeTextColor", label: "Text" },
    ],
  },
  { id: "text", label: "Other text", fields: [{ key: "textColor", label: "Main text colour" }] },
  { id: "stock", label: "Stock warning", fields: [{ key: "stockWarningColor", label: "Text" }] },
];

const FAINT_OUTLINE = "#e1e1e1";
const HOVER_OUTLINE = "#bfbfbf";
const INK = "#303030";
const HILITE = "#2c6ecb";

/** The colour a part actually shows, following the same fallbacks as the widget. */
function shown(s: WidgetSettings, key: ColorKey) {
  const v = s[key];
  if (v) return v;
  if (key === "borderColor") return FAINT_OUTLINE;
  if (key === "hoverBorderColor") return HOVER_OUTLINE;
  if (key === "hoverBackgroundColor") return s.backgroundColor;
  if (key === "hoverTextColor") return s.titleColor || s.textColor;
  return s.textColor;
}

/** What an empty optional colour falls back to, for the hint and reset button. */
function fallbackText(key: ColorKey): [hint: string, reset: string] {
  if (key === "borderColor") return ["Using a faint grey.", "Use faint grey"];
  if (key === "hoverBorderColor") return ["Using a darker grey.", "Use darker grey"];
  if (key === "hoverBackgroundColor") return ["Same as the card background.", "Same as card background"];
  if (key === "hoverTextColor") return ["Text keeps its normal colours.", "Keep normal text colours"];
  return ["Using the main text colour.", "Use main text colour"];
}

function samePalette(s: WidgetSettings, colors: Partial<WidgetSettings>) {
  return (Object.keys(colors) as ColorKey[]).every(
    (k) => String(s[k]).toLowerCase() === String(colors[k]).toLowerCase(),
  );
}

/**
 * Look-and-feel controls shared by the offer editor and the Settings page:
 * layout tiles, shape sliders, colour schemes with undo, and a clickable sample
 * for picking the colour of each part of the widget.
 */
export function StyleEditor({
  value: s,
  onChange,
  money = (n) => `£${n.toFixed(2)}`,
}: {
  value: WidgetSettings;
  onChange: (patch: Partial<WidgetSettings>) => void;
  /** Formats the sample prices in the shop's currency. */
  money?: (n: number) => string;
}) {
  const [part, setPart] = useState<PartId>("selected");
  const [history, setHistory] = useState<WidgetSettings[]>([]);

  const applyScheme = (colors: Partial<WidgetSettings>) => {
    setHistory((h) => [...h.slice(-19), s]);
    onChange({ ...PART_COLOR_RESET, ...colors });
  };
  const undo = () => {
    const prev = history[history.length - 1];
    if (!prev) return;
    setHistory((h) => h.slice(0, -1));
    onChange(prev);
  };

  const active = PARTS.find((p) => p.id === part) ?? PARTS[0];

  return (
    <s-stack gap="large-100">
      <Group title="Layout">
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10 }}>
          <LayoutTile
            label="Stacked list"
            hint="One row per tier"
            selected={s.layout === "stack"}
            onClick={() => onChange({ layout: "stack" })}
          >
            <div style={{ display: "grid", gap: 4 }}>
              {[0, 1, 2].map((i) => (
                <div key={i} style={miniCard(i === 1)}>
                  <span style={miniDot(i === 1)} />
                  <span style={miniLine(28)} />
                  <span style={{ ...miniLine(14), marginLeft: "auto" }} />
                </div>
              ))}
            </div>
          </LayoutTile>
          <LayoutTile
            label="Side by side"
            hint="Boxes in a row"
            selected={s.layout === "grid"}
            onClick={() => onChange({ layout: "grid" })}
          >
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 4 }}>
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  style={{ ...miniCard(i === 1), flexDirection: "column", height: 52, justifyContent: "center" }}
                >
                  <span style={miniLine(18)} />
                  <span style={miniLine(12)} />
                </div>
              ))}
            </div>
          </LayoutTile>
          <LayoutTile
            label="Price cards"
            hint="Add 18 · £4.89/unit · Save 5%"
            selected={s.layout === "cards"}
            onClick={() => onChange({ layout: "cards" })}
          >
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 4 }}>
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  style={{ ...miniCard(i === 1), flexDirection: "column", alignItems: "flex-start", height: 52, justifyContent: "center", gap: 4 }}
                >
                  <span style={miniLine(16)} />
                  <span style={{ ...miniLine(20), opacity: 0.5 }} />
                  <span style={{ ...miniLine(14), background: "#1f8a4c" }} />
                </div>
              ))}
            </div>
          </LayoutTile>
        </div>
        {s.layout === "cards" && (
          <s-stack gap="small-200">
            <s-text color="subdued">
              Use {"{qty}"} for the quantity, {"{price}"} for the price each and {"{percent}"} for the saving.
              Card prices are shown without VAT, and the full-price line&apos;s {"{price}"} includes VAT,
              whether or not your Shopify prices include tax. A tier&apos;s own title replaces the card title.
            </s-text>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10 }}>
              <s-text-field
                label="Card title"
                value={s.cardTitleText}
                onInput={(e) => onChange({ cardTitleText: e.currentTarget.value })}
              />
              <s-text-field
                label="Price line"
                value={s.cardPriceText}
                onInput={(e) => onChange({ cardPriceText: e.currentTarget.value })}
              />
              <s-text-field
                label="Saving line"
                value={s.cardSaveText}
                onInput={(e) => onChange({ cardSaveText: e.currentTarget.value })}
              />
              <s-text-field
                label="Full-price line"
                details="Shown on cards with no discount"
                value={s.cardVatText}
                onInput={(e) => onChange({ cardVatText: e.currentTarget.value })}
              />
              <s-number-field
                label="VAT rate"
                suffix="%"
                min={0}
                max={100}
                details="0 hides the full-price line"
                value={String(s.vatRate)}
                onInput={(e) => onChange({ vatRate: Math.max(0, Number(e.currentTarget.value) || 0) })}
              />
            </div>
          </s-stack>
        )}
        <s-switch
          label="Show the picked tier's price in the product price at the top of the page"
          details="Swaps the theme's price (with and without VAT) for the tier's price each. On in Settings means on for every offer. Works with most themes."
          checked={!!s.updateProductPrice}
          onChange={(e) => onChange({ updateProductPrice: e.currentTarget.checked })}
        />
      </Group>

      <Group title="Shape">
        <Slider
          label="Corner roundness"
          min={0}
          max={40}
          value={s.borderRadius}
          onChange={(v) => onChange({ borderRadius: v })}
        />
        <Slider
          label="Spacing"
          min={4}
          max={24}
          value={s.spacing}
          onChange={(v) => onChange({ spacing: v })}
        />
        <Slider
          label="Selected border"
          min={1}
          max={4}
          value={s.borderWidth}
          onChange={(v) => onChange({ borderWidth: v })}
        />
      </Group>

      <Group
        title="Colour scheme"
        action={
          <s-button variant="tertiary" icon="undo" disabled={!history.length || undefined} onClick={undo}>
            Undo
          </s-button>
        }
      >
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {PALETTES.map((p) => {
            const current = samePalette(s, p.colors);
            return (
              <button
                key={p.name}
                type="button"
                title={p.name}
                aria-label={`Use the ${p.name} colour scheme`}
                aria-pressed={current}
                onClick={() => applyScheme(p.colors)}
                style={{
                  width: 34,
                  height: 34,
                  padding: 3,
                  borderRadius: "50%",
                  border: `2px solid ${current ? INK : "transparent"}`,
                  background: "#fff",
                  cursor: "pointer",
                }}
              >
                <span
                  style={{
                    display: "block",
                    width: "100%",
                    height: "100%",
                    borderRadius: "50%",
                    boxShadow: "inset 0 0 0 1px rgba(0,0,0,0.12)",
                    background: `conic-gradient(${p.colors.accentColor} 0 50%, ${p.colors.selectedBackgroundColor} 50% 80%, ${p.colors.badgeColor} 80% 100%)`,
                  }}
                />
              </button>
            );
          })}
        </div>
      </Group>

      <Group title="Colours">
        <s-text color="subdued">Click any part of the sample to change its colour.</s-text>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)",
            gap: 16,
            alignItems: "start",
          }}
        >
          <Sample s={s} part={part} onPick={setPart} money={money} />
          <div style={{ display: "grid", gap: 12 }}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {PARTS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={p.id === part}
                  onClick={() => setPart(p.id)}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "3px 9px 3px 4px",
                    borderRadius: 999,
                    border: `1px solid ${p.id === part ? INK : "#d4d4d4"}`,
                    background: p.id === part ? "#f1f1f1" : "#fff",
                    font: "inherit",
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  <span style={{ display: "flex" }}>
                    {p.fields.map((f) => (
                      <span
                        key={f.key}
                        style={{
                          width: 14,
                          height: 14,
                          marginRight: -3,
                          borderRadius: "50%",
                          background: shown(s, f.key),
                          boxShadow: "0 0 0 1px #fff, 0 0 0 2px rgba(0,0,0,0.12)",
                        }}
                      />
                    ))}
                  </span>
                  <span style={{ marginLeft: 3 }}>{p.label}</span>
                </button>
              ))}
            </div>
            <div
              style={{
                display: "grid",
                gap: 10,
                padding: 12,
                borderRadius: 10,
                background: "#f7f7f7",
              }}
            >
              <s-text type="strong">{active.label}</s-text>
              {active.fields.map((f) => (
                <s-stack key={f.key} gap="small-100">
                  <s-color-field
                    label={f.label}
                    value={shown(s, f.key)}
                    details={
                      f.optional && !s[f.key] ? fallbackText(f.key)[0] : undefined
                    }
                    onChange={(e) => onChange({ [f.key]: e.currentTarget.value } as Partial<WidgetSettings>)}
                  />
                  <s-stack direction="inline" gap="small-200">
                    <EyeDropperButton
                      label={`${active.label} ${f.label.toLowerCase()}`}
                      onPick={(hex) => onChange({ [f.key]: hex } as Partial<WidgetSettings>)}
                    />
                    {f.optional && s[f.key] && (
                      <s-button
                        variant="tertiary"
                        onClick={() => onChange({ [f.key]: "" } as Partial<WidgetSettings>)}
                      >
                        {fallbackText(f.key)[1]}
                      </s-button>
                    )}
                  </s-stack>
                </s-stack>
              ))}
            </div>
          </div>
        </div>
      </Group>
    </s-stack>
  );
}

const noSubscribe = () => () => {};

interface EyeDropperLike {
  open: () => Promise<{ sRGBHex: string }>;
}

/**
 * "Pick from screen": the browser's eyedropper (Chrome and Edge) lets the
 * merchant click any pixel on screen, including another website in another
 * window, and use that colour. Hidden where the browser doesn't support it.
 */
function EyeDropperButton({ label, onPick }: { label: string; onPick: (hex: string) => void }) {
  // False during server rendering, then the browser's real answer.
  const supported = useSyncExternalStore(
    noSubscribe,
    () => "EyeDropper" in window,
    () => false,
  );
  if (!supported) return null;
  const pick = async () => {
    try {
      const Ctor = (window as unknown as { EyeDropper: new () => EyeDropperLike }).EyeDropper;
      const { sRGBHex } = await new Ctor().open();
      onPick(sRGBHex);
    } catch {
      // Cancelled with Esc.
    }
  };
  return (
    <s-button icon="eye-dropper" accessibilityLabel={`Pick ${label} from screen`} onClick={pick}>
      Pick from screen
    </s-button>
  );
}

function Group({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <s-stack gap="small-300">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", minHeight: 28 }}>
        <s-text type="strong">{title}</s-text>
        {action}
      </div>
      {children}
    </s-stack>
  );
}

function LayoutTile({
  label,
  hint,
  selected,
  onClick,
  children,
}: {
  label: string;
  hint: string;
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      style={{
        display: "grid",
        gap: 10,
        padding: 12,
        textAlign: "left",
        borderRadius: 12,
        border: `2px solid ${selected ? INK : "#e3e3e3"}`,
        background: selected ? "#fafafa" : "#fff",
        cursor: "pointer",
        font: "inherit",
      }}
    >
      <div style={{ padding: 10, borderRadius: 8, background: "#f1f1f1" }}>{children}</div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
        <span>
          <span style={{ display: "block", fontWeight: 600, fontSize: 13 }}>{label}</span>
          <span style={{ display: "block", fontSize: 12, color: "#616161" }}>{hint}</span>
        </span>
        <span
          aria-hidden
          style={{
            width: 18,
            height: 18,
            flex: "none",
            borderRadius: "50%",
            border: `2px solid ${selected ? INK : "#c4c4c4"}`,
            background: selected ? INK : "transparent",
            boxShadow: selected ? "inset 0 0 0 3px #fff" : undefined,
          }}
        />
      </div>
    </button>
  );
}

const miniCard = (on: boolean): CSSProperties => ({
  display: "flex",
  alignItems: "center",
  gap: 5,
  height: 16,
  padding: "0 6px",
  borderRadius: 4,
  background: "#fff",
  boxShadow: on ? `inset 0 0 0 1.5px ${INK}` : "inset 0 0 0 1px #d4d4d4",
});
const miniDot = (on: boolean): CSSProperties => ({
  width: 7,
  height: 7,
  flex: "none",
  borderRadius: "50%",
  background: on ? INK : "#fff",
  boxShadow: "inset 0 0 0 1px #9a9a9a",
});
const miniLine = (w: number): CSSProperties => ({
  display: "block",
  width: w,
  height: 4,
  borderRadius: 2,
  background: "#c4c4c4",
  margin: "2px auto",
});

function Slider({
  label,
  min,
  max,
  value,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <label style={{ display: "grid", gridTemplateColumns: "130px 1fr 52px", alignItems: "center", gap: 12, fontSize: 13 }}>
      <span>{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={1}
        value={value}
        onChange={(e) => onChange(Number(e.currentTarget.value))}
        style={{ width: "100%", accentColor: INK }}
      />
      <span style={{ textAlign: "right", fontVariantNumeric: "tabular-nums", color: "#616161" }}>
        {value} px
      </span>
    </label>
  );
}

/** A small, fixed sample of the widget whose parts can be clicked. */
function Sample({
  s,
  part,
  onPick,
  money,
}: {
  s: WidgetSettings;
  part: PartId;
  onPick: (p: PartId) => void;
  money: (n: number) => string;
}) {
  // One handler for the whole sample; each clickable part carries data-part.
  // Keyboard users pick parts with the buttons beside the sample.
  const pick = (e: MouseEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-part]");
    if (el?.dataset.part) onPick(el.dataset.part as PartId);
  };
  const ring = (p: PartId): CSSProperties =>
    part === p ? { outline: `2px dashed ${HILITE}`, outlineOffset: 2, borderRadius: 3 } : {};
  const hit: CSSProperties = { cursor: "pointer" };
  const gap = Math.min(s.spacing, 14);
  const [hovered, setHovered] = useState<number | null>(null);

  const card = (selected: boolean, children: (hovering: boolean) => ReactNode, badge?: string, id = 0) => {
    // Unselected cards show their mouseover colours when hovered, or when
    // "Card on mouseover" is being edited (first card only).
    const hovering = !selected && (hovered === id || (part === "hover" && id === 1));
    const myPart: PartId = selected ? "selected" : hovering ? "hover" : "card";
    return (
    <div
      data-part={myPart}
      onMouseEnter={() => !selected && setHovered(id)}
      onMouseLeave={() => setHovered(null)}
      style={{
        ...hit,
        position: "relative",
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: `${gap}px ${gap + 2}px`,
        marginTop: badge ? 8 : 0,
        borderRadius: s.borderRadius,
        background: selected
          ? s.selectedBackgroundColor
          : hovering
            ? shown(s, "hoverBackgroundColor")
            : s.backgroundColor,
        boxShadow: selected
          ? `inset 0 0 0 ${s.borderWidth}px ${s.accentColor}`
          : `inset 0 0 0 1px ${hovering ? shown(s, "hoverBorderColor") : s.borderColor || "rgba(0,0,0,0.12)"}`,
        ...(part === myPart
          ? { outline: `2px dashed ${HILITE}`, outlineOffset: 3 }
          : {}),
      }}
    >
      {badge && (
        <span
          data-part="badge"
          style={{
            ...hit,
            position: "absolute",
            top: -9,
            right: 10,
            padding: "1px 8px",
            borderRadius: 999,
            fontSize: 10,
            fontWeight: 700,
            background: s.badgeColor,
            color: s.badgeTextColor,
            ...ring("badge"),
          }}
        >
          {badge}
        </span>
      )}
      <span
        style={{
          width: 13,
          height: 13,
          flex: "none",
          borderRadius: "50%",
          border: `2px solid ${selected ? s.accentColor : "rgba(0,0,0,0.35)"}`,
          background: selected ? s.accentColor : "transparent",
          boxShadow: selected ? `inset 0 0 0 2px ${s.selectedBackgroundColor}` : undefined,
        }}
      />
      {children(hovering)}
    </div>
    );
  };

  const body = (title: string, tag: string, sub: string, price: string, was?: string, stockNote?: string) =>
    function cardBody(hovering: boolean) {
    // On mouseover, one text colour (if set) replaces the per-part colours.
    const ink = (key: ColorKey) => (hovering && s.hoverTextColor ? s.hoverTextColor : shown(s, key));
    return (
    <>
      <span style={{ flex: 1, minWidth: 0 }}>
        <span data-part="title" style={{ ...hit, fontWeight: 700, color: ink("titleColor"), ...ring("title") }}>
          {title}
        </span>
        {tag && (
          <span
            data-part="tag"
            style={{
              ...hit,
              display: "inline-block",
              marginLeft: 5,
              padding: "0 5px",
              borderRadius: 4,
              fontSize: 10,
              fontWeight: 700,
              background: s.tagColor,
              color: s.tagTextColor,
              ...ring("tag"),
            }}
          >
            {tag}
          </span>
        )}
        <span
          data-part="subtitle"
          style={{
            ...hit,
            display: "block",
            fontSize: 11,
            fontWeight: 600,
            opacity: 0.8,
            color: ink("subtitleColor"),
            ...ring("subtitle"),
          }}
        >
          {sub}
        </span>
        {stockNote && (
          <span
            data-part="stock"
            style={{
              ...hit,
              display: "block",
              fontSize: 10,
              fontWeight: 600,
              color: s.stockWarningColor,
              ...ring("stock"),
            }}
          >
            {stockNote}
          </span>
        )}
      </span>
      <span style={{ textAlign: "right", whiteSpace: "nowrap" }}>
        <span data-part="price" style={{ ...hit, fontWeight: 700, color: ink("priceColor"), ...ring("price") }}>
          {price}
        </span>
        <span data-part="text" style={{ ...hit, fontSize: 10, opacity: 0.75, color: ink("textColor"), ...ring("text") }}>
          {" "}each
        </span>
        {was && (
          <span
            data-part="compare"
            style={{
              ...hit,
              display: "block",
              fontSize: 11,
              textDecoration: "line-through",
              opacity: 0.55,
              color: ink("compareColor"),
              ...ring("compare"),
            }}
          >
            {was}
          </span>
        )}
      </span>
    </>
    );
  };

  return (
    <div
      role="presentation"
      onClick={pick}
      style={{
        display: "grid",
        gap,
        padding: 14,
        borderRadius: 12,
        background: "#f7f7f7",
        color: s.textColor,
        fontSize: 13,
      }}
    >
      <div
        data-part="heading"
        style={{ ...hit, textAlign: "center", fontWeight: 700, color: shown(s, "headingColor"), ...ring("heading") }}
      >
        Buy more, save more
      </div>
      {card(false, body("1 item", "", "Standard price", money(10)), undefined, 1)}
      {card(true, body("2 – 4 items", "10% OFF", "Great for gifts", money(9), money(10)), "Most popular")}
      {card(false, body("5+ items", "20% OFF", "Best value", money(8), money(10), "Only 4 left in stock"), undefined, 3)}
    </div>
  );
}
