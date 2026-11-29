import React from "react";
import type { ActionIconId, IconSize } from "./types";

export function ChevronIcon({ direction, size = "14" }: { direction: "left" | "right"; size?: IconSize }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
    <path d={direction === "left" ? "m15.5 5-7 7 7 7" : "m8.5 5 7 7-7 7"} fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

export function StarIcon({ filled = false }: { filled?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
      <path d="m12 3.4 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 10l6.2-.9L12 3.4Z"
        fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

export function RefreshIcon({ size = "1em" }: { size?: IconSize }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      <path
        fill="currentColor"
        d="M17.65 6.35A7.95 7.95 0 0 0 12 4a8 8 0 1 0 8 8h-2a6 6 0 1 1-6-6c1.66 0 3.14.69 4.22 1.78L14 10h6V4l-2.35 2.35z"
      />
    </svg>
  );
}

// An arrow onto a tray, drawn on the 18 px icon box with one 1.5 px stroke, the weight
// the rest of the set has at 18 px. Straight edges sit on half pixels, which are
// whole device pixels at 2x, and the drawing is centred in the box: vertically
// exactly, horizontally within the quarter pixel that a 1.5 px shaft on device
// pixels allows. At 36 px every edge is a whole pixel.
export function DownloadIcon({ size = "1em" }: { size?: IconSize }) {
  return <svg viewBox="0 0 18 18" width={size} height={size} aria-hidden="true" focusable="false" data-icon="download">
    <path d="M9.25 2.5V10.5M5 6.25l4.25 4.25 4.25-4.25M3.5 14.75H15" fill="none" stroke="currentColor"
      strokeWidth="1.5" strokeLinecap="butt" strokeLinejoin="miter" />
  </svg>;
}

export function SettingsIcon({ size = "1em" }: { size?: IconSize }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      <path
        fill="currentColor"
        d="M19.14 12.94a7.3 7.3 0 0 0 .06-.94 7.3 7.3 0 0 0-.06-.94l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.6-.22l-2.39.96a7.2 7.2 0 0 0-1.62-.94l-.36-2.54a.5.5 0 0 0-.5-.42h-3.84a.5.5 0 0 0-.5.42l-.36 2.54a7.2 7.2 0 0 0-1.62.94l-2.39-.96a.5.5 0 0 0-.6.22L2.7 8.84a.5.5 0 0 0 .12.64l2.03 1.58a7.3 7.3 0 0 0-.06.94c0 .32.02.63.06.94l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32a.5.5 0 0 0 .6.22l2.39-.96c.5.4 1.04.72 1.62.94l.36 2.54a.5.5 0 0 0 .5.42h3.84a.5.5 0 0 0 .5-.42l.36-2.54c.58-.22 1.12-.54 1.62-.94l2.39.96a.5.5 0 0 0 .6-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.03-1.58zM12 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z"
      />
    </svg>
  );
}

export function FolderIcon({ size = "1em" }: { size?: IconSize }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      <path
        fill="currentColor"
        d="M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8L10 4z"
      />
    </svg>
  );
}

export function XIcon({ size = "1em" }: { size?: IconSize }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      <path
        fill="currentColor"
        d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"
      />
    </svg>
  );
}

export function ActionIcon({ icon, size = "1em" }: { icon: ActionIconId; size?: IconSize }) {
  if (icon === "refresh") return <RefreshIcon size={size} />;
  if (icon === "folder") return <FolderIcon size={size} />;
  if (icon === "download") return <DownloadIcon size={size} />;
  if (icon === "trash") return <TrashIcon size={size} />;
  return <XIcon size={size} />;
}

export function TrashIcon({ size = "18" }: { size?: IconSize }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
    <path fill="currentColor" d="M9 2h6l1 2h4v2H4V4h4l1-2zm1 6h2v9h-2V8zm4 0h2v9h-2V8zM6 6h12l-1 14a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2L6 6z" />
  </svg>;
}

// A window with a right-hand panel: shows or hides the inspector in place.
export function InspectorIcon({ size = "1em" }: { size?: IconSize }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
    <rect x="3" y="4.5" width="18" height="15" rx="2" fill="none" stroke="currentColor" strokeWidth="1.8" />
    <path d="M14.5 5.4h5.6v13.2h-5.6z" fill="currentColor" opacity="0.35" />
    <path d="M14.5 4.5v15" stroke="currentColor" strokeWidth="1.8" />
  </svg>;
}
