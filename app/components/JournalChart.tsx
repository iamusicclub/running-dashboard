"use client";

import { useEffect, useRef, useState } from "react";
import type { Point } from "../../lib/journal";

type Props = {
  label: string;
  points: Point[];
  format: (value: number) => string;
  invert?: boolean;
  bars?: boolean;
  band?: readonly [number, number] | null;
};

const padLeft = 41;
const padRight = 15;
const accent = "#184bd3";

export default function JournalChart({
  label,
  points,
  format,
  invert,
  bars,
  band,
}: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const values = points.flatMap((point) =>
    point.value === null ? [] : [point.value],
  );
  const defaultIndex = points.reduce(
    (last, point, index) => (point.value === null ? last : index),
    0,
  );
  const active = Math.min(points.length - 1, selected ?? defaultIndex);
  const point = points[active];

  useEffect(() => {
    const el = canvas.current;
    if (!el || !values.length) return;

    function paint(element: HTMLCanvasElement) {
      const context = element.getContext("2d");
      if (!context) return;
      const width = element.clientWidth,
        height = element.clientHeight;
      if (width <= padLeft + padRight || height < 40) return;
      const ratio = window.devicePixelRatio || 1;
      element.width = Math.round(width * ratio);
      element.height = Math.round(height * ratio);
      context.scale(ratio, ratio);
      const right = width - padRight,
        top = 12,
        bottom = height - 24;
      const fullValues = [...values, ...(band ?? [])];
      const low = Math.min(...fullValues, ...(bars && !invert ? [0] : []));
      const high = Math.max(...fullValues, ...(bars && !invert ? [0] : []));
      const tickSize = Math.max(1, Math.ceil(Math.max(1, high - low) / 3));
      const floor = Math.floor(low / tickSize) * tickSize;
      const ceiling = Math.max(
        floor + 3 * tickSize,
        Math.ceil(high / tickSize) * tickSize,
      );
      const slot = (right - padLeft) / points.length;
      const x = (index: number) =>
        bars || points.length === 1
          ? padLeft + (index + 0.5) * slot
          : padLeft + (index * (right - padLeft)) / (points.length - 1);
      const y = (value: number) => {
        const fraction = (value - floor) / (ceiling - floor);
        return invert
          ? top + fraction * (bottom - top)
          : bottom - fraction * (bottom - top);
      };

      if (band) {
        context.fillStyle = "#e8eefb";
        context.fillRect(
          padLeft,
          Math.min(y(band[0]), y(band[1])),
          right - padLeft,
          Math.max(2, Math.abs(y(band[1]) - y(band[0]))),
        );
      }
      context.font = "11px system-ui, sans-serif";
      context.textBaseline = "middle";
      context.textAlign = "right";
      context.lineWidth = 1;
      for (let tick = floor; tick <= ceiling; tick += tickSize) {
        const line = y(tick);
        context.fillStyle = "#555f70";
        context.fillText(format(tick), padLeft - 7, line, padLeft - 8);
        context.strokeStyle = "#e0e4ea";
        context.beginPath();
        context.moveTo(padLeft, line);
        context.lineTo(right, line);
        context.stroke();
      }

      const step = Math.max(
        1,
        Math.ceil(points.length / (width < 380 ? 4 : 6)),
      );
      context.textAlign = "center";
      context.textBaseline = "top";
      for (const [index, item] of points.entries()) {
        if (
          index !== points.length - 1 &&
          (index % step !== 0 ||
            (index > 0 && index + step > points.length - 1))
        )
          continue;
        context.fillText(
          item.shortLabel ?? item.label,
          Math.min(right - 8, Math.max(padLeft, x(index))),
          bottom + 7,
          55,
        );
      }

      if (bars) {
        const baseline = invert ? bottom : y(0);
        for (const [index, item] of points.entries()) {
          if (item.value === null) continue;
          const size = Math.min(27, slot * 0.64);
          context.fillStyle = index === active ? accent : "#7890c7";
          context.fillRect(
            x(index) - size / 2,
            Math.min(baseline, y(item.value)),
            size,
            Math.max(1, Math.abs(baseline - y(item.value))),
          );
        }
      } else {
        context.strokeStyle = accent;
        context.lineWidth = 2;
        context.beginPath();
        let previous = false;
        for (const [index, item] of points.entries()) {
          if (item.value === null) {
            previous = false;
            continue;
          }
          if (previous) context.lineTo(x(index), y(item.value));
          else context.moveTo(x(index), y(item.value));
          previous = true;
        }
        context.stroke();
        context.fillStyle = "#7890c7";
        for (const [index, item] of points.entries()) {
          if (item.value === null) continue;
          context.beginPath();
          context.arc(x(index), y(item.value), 2.4, 0, Math.PI * 2);
          context.fill();
        }
      }

      if (point?.value !== null && point?.value !== undefined) {
        context.lineWidth = 1;
        context.strokeStyle = "#7890c7";
        context.setLineDash([3, 4]);
        context.beginPath();
        context.moveTo(x(active), top);
        context.lineTo(x(active), bottom);
        context.stroke();
        context.setLineDash([]);
        context.fillStyle = accent;
        context.strokeStyle = "#fbfbfa";
        context.lineWidth = 2;
        context.beginPath();
        context.arc(x(active), y(point.value), 4.5, 0, 2 * Math.PI);
        context.fill();
        context.stroke();
      }
    }
    paint(el);
    const observer = new ResizeObserver(() => paint(el));
    observer.observe(el);
    return () => observer.disconnect();
  }, [points, format, invert, bars, band, active, point, values]);

  if (!values.length)
    return <p className="empty-chart">No recorded data for this view.</p>;

  function selectAt(event: React.PointerEvent<HTMLCanvasElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const fraction =
      (event.clientX - box.left - padLeft) / (box.width - padLeft - padRight);
    const index = bars
      ? Math.floor(fraction * points.length)
      : Math.round(fraction * (points.length - 1));
    setSelected(Math.max(0, Math.min(points.length - 1, index)));
  }

  return (
    <figure className="plot">
      <canvas
        ref={canvas}
        aria-label={`${label}. Use the left and right arrow keys to inspect points.`}
        tabIndex={0}
        onPointerMove={(event) => {
          if (event.pointerType === "mouse") selectAt(event);
        }}
        onPointerDown={selectAt}
        onKeyDown={(event) => {
          const directions: Record<string, number> = {
            ArrowLeft: active - 1,
            ArrowRight: active + 1,
            Home: 0,
            End: points.length - 1,
          };
          if (!(event.key in directions)) return;
          event.preventDefault();
          setSelected(
            Math.max(0, Math.min(points.length - 1, directions[event.key])),
          );
        }}
      />
      <figcaption aria-live="polite" className="plot-readout">
        {point?.label} ·{" "}
        <strong>
          {point?.value === null || point?.value === undefined
            ? "No data"
            : format(point.value)}
        </strong>
      </figcaption>
    </figure>
  );
}
