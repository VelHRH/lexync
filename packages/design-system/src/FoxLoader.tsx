'use client';

import { type ReactNode, useEffect, useId, useState } from 'react';

export type FoxAccessorySlot = 'head' | 'eyes' | 'face' | 'neck';

export const foxAccessoryAnchors: Record<FoxAccessorySlot, { x: number; y: number }> = {
  head: { x: 50, y: 36 },
  eyes: { x: 50, y: 46 },
  face: { x: 50, y: 57 },
  neck: { x: 50, y: 71 },
};

export const foxLoaderDelayMs = 300;

export type FoxAccessories = Partial<Record<FoxAccessorySlot, ReactNode>>;

function FoxAnchor({ slot, children }: { slot: FoxAccessorySlot; children?: ReactNode }) {
  const { x, y } = foxAccessoryAnchors[slot];
  return <g className="fox-anchor" data-fox-anchor={slot} transform={`translate(${x} ${y})`}>{children}</g>;
}

export function Fox({ className, accessories = {} }: { className?: string; accessories?: FoxAccessories }) {
  const faceMask = `fox-face-${useId().replace(/:/g, '')}`;

  return <svg className={className ? `fox ${className}` : 'fox'} viewBox="12 6 90 86" aria-hidden="true" focusable="false">
    <defs>
      <mask id={faceMask} maskUnits="userSpaceOnUse" x="12" y="6" width="90" height="86">
        <rect x="12" y="6" width="90" height="86" fill="white" />
        <g className="fox-eyes" data-fox-layer="eyes" fill="none" stroke="black" strokeLinecap="round" strokeWidth="2.6">
          <path d="M27.8 47.6Q34.6 40 41.6 49.4" />
          <path d="M58.4 49.4Q65.4 40 72.2 47.6" />
        </g>
        <path d="M45 53H55Q55.8 53.4 55.4 54.4L50.6 59.6Q50 60 49.4 59.6L44.6 54.4Q44.2 53.4 45 53Z" fill="black" />
      </mask>
    </defs>
    <g className="fox-tail" data-fox-layer="tail">
      <path d="M79 76Q93 76.5 97.4 66Q100 58.6 95.2 51.6Q94.2 59.8 89.2 64Q85.2 67.4 79 68Z" />
    </g>
    <g className="fox-body" data-fox-layer="body">
      <path d="M18.4 55.8Q17 55.6 17 57V69.8Q17 72.6 19.6 74Q35 81 47 85.6Q49 86.4 50 88Q51 86.4 53 85.6Q65 81 80.4 74Q83 72.6 83 69.8V57Q83 55.6 81.6 55.8Q64 64 55 69Q52 70.8 50 73.6Q48 70.8 45 69Q36 64 18.4 55.8Z" />
      <FoxAnchor slot="neck">{accessories.neck}</FoxAnchor>
    </g>
    <g className="fox-head" data-fox-layer="head">
      <path d="M17 12.5Q17 9.5 19.5 10.5L38 29.5Q38.8 30.8 37.4 31Q27 30 21 37Q18.6 40 17.8 42.6Q17 43.4 17 42Z" />
      <path d="M83 12.5Q83 9.5 80.5 10.5L62 29.5Q61.2 30.8 62.6 31Q73 30 79 37Q81.4 40 82.2 42.6Q83 43.4 83 42Z" />
      <path mask={`url(#${faceMask})`} d="M18.6 50.8Q23 41 28 37.5Q33 33.6 40 34.6Q45 35.4 47.5 37Q50 38.2 52.5 37Q55 35.4 60 34.6Q67 33.6 72 37.5Q77 41 81.4 50.8Q82 52.4 80.6 53Q66 59.5 56 64.5Q52 66.6 50 69Q48 66.6 44 64.5Q34 59.5 19.4 53Q18 52.4 18.6 50.8Z" />
      <FoxAnchor slot="head">{accessories.head}</FoxAnchor>
      <FoxAnchor slot="eyes">{accessories.eyes}</FoxAnchor>
      <FoxAnchor slot="face">{accessories.face}</FoxAnchor>
    </g>
  </svg>;
}

export function FoxLoader({ size = 'large', accessories }: { size?: 'large' | 'small'; accessories?: FoxAccessories }) {
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setShown(true), foxLoaderDelayMs);
    return () => window.clearTimeout(timer);
  }, []);

  return <span className={`fox-loader-slot fox-loader-${size}`} aria-hidden="true">
    {shown && <span className="fox-loader" data-ui="fox-loader" aria-hidden="true"><Fox accessories={accessories} /></span>}
  </span>;
}
