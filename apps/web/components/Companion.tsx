'use client';

import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { useToast } from '@lexync/design-system/toast';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { ACCESSORY_SLOT_NAMES, ACCESSORY_SLOTS, accessorySource, COMPANION_NAME_LIMIT, companionLabel, equipAccessory, resetCompanion, setCompanionName, unequipAccessory, useCompanion, type Accessory, type AccessorySlot, type Companion } from '../lib/companion';
import { Fox, FoxLoader, type FoxAccessories } from '@lexync/design-system/fox-loader';

function KnittedScarf() {
  return <g className="accessory accessory-knitted-scarf" data-accessory="knitted_scarf">
    <path className="accessory-knit" d="M-17.5 -6.2Q0 3.2 17.5 -6.2L18.6 -.4Q0 9.4 -18.6 -.4Z" />
    <path className="accessory-knit" d="M5.2 3.4L11.6 3L14.4 15.6Q14.6 16.6 13.6 16.8L8.4 17.6Q7.4 17.7 7.2 16.7Z" />
    <g className="accessory-knit-rib">
      <path d="M-12 -2.4L-11.4 2.6M-6 -.8L-5.7 4.4M0 -.2V5M6 -.8L5.7 4.4M12 -2.4L11.4 2.6" />
      <path d="M8.4 7.4L12.6 7M9.2 11.6L13.4 11.2" />
      <path d="M8.6 17.6L8.2 20M10.8 17.3L10.6 19.8M13 17L13.2 19.4" />
    </g>
  </g>;
}

function RoundGlasses() {
  return <g className="accessory accessory-frames" data-accessory="round_glasses">
    <circle className="accessory-lens" cx="-15.3" cy=".6" r="6.6" />
    <circle className="accessory-lens" cx="15.3" cy=".6" r="6.6" />
    <path d="M-8.8 -.2Q0 -3.4 8.8 -.2M-21.9 -.4L-27.6 -2.8M21.9 -.4L27.6 -2.8" fill="none" />
  </g>;
}

function HalfMoonGlasses() {
  return <g className="accessory accessory-frames" data-accessory="half_moon_glasses">
    <path className="accessory-lens" d="M-22.2 2.4H-8.4A6.9 6.9 0 0 1 -22.2 2.4Z" />
    <path className="accessory-lens" d="M8.4 2.4H22.2A6.9 6.9 0 0 1 8.4 2.4Z" />
    <path d="M-8.4 2.4Q0 -.6 8.4 2.4M-22.2 2.4L-27.8 -.6M22.2 2.4L27.8 -.6" fill="none" />
  </g>;
}

const sunglassLens = 'M-23.4 -3.2H-7.6Q-6.6 -3.2 -6.8 -2.2L-8.4 4.6Q-9.6 8.2 -13.6 8.2H-17.6Q-22.4 8.2 -23.6 3.8L-24.4 -1.8Q-24.6 -3.2 -23.4 -3.2Z';

function Sunglasses() {
  return <g className="accessory accessory-frames accessory-sunglasses" data-accessory="sunglasses">
    <path className="accessory-shade" d={sunglassLens} />
    <path className="accessory-shade" d={sunglassLens} transform="scale(-1 1)" />
    <path d="M-7.2 -2.4H7.2M-24.2 -2.2L-28 -3.4M24.2 -2.2L28 -3.4" fill="none" />
    <path className="accessory-glint" d="M-20.6 -.6L-17.4 -.6M10.6 -.6L13.8 -.6" fill="none" />
  </g>;
}

function Monocle() {
  return <g className="accessory accessory-frames accessory-monocle" data-accessory="monocle">
    <circle className="accessory-lens" cx="15.3" cy=".6" r="7" />
    <path className="accessory-chain" d="M15.3 7.6Q14 16 18.6 21.6Q22 25.6 21.4 31" fill="none" />
  </g>;
}

function Beret() {
  return <g className="accessory" data-accessory="beret">
    <path className="accessory-knit" d="M-16.4 -2.2Q-19.2 -9.4 -8.2 -12.6Q5 -15.8 15.8 -10.2Q20.6 -7.4 17.8 -3.2Q15.2 -.2 9 -1Q0 -2.6 -9.2 -.8Q-14.8 .2 -16.4 -2.2Z" />
    <path className="accessory-knit-rib" d="M-14.6 -2.6Q0 -5.4 15.6 -3.2" />
    <path className="accessory-stalk" d="M1.4 -13.6L2.6 -17.2" />
  </g>;
}

function KnitBeanie() {
  return <g className="accessory" data-accessory="knit_beanie">
    <path className="accessory-knit" d="M-13.2 -5Q-13.6 -19.4 0 -19.8Q13.6 -19.4 13.2 -5Z" />
    <circle className="accessory-knit" cx="0" cy="-21.6" r="3.8" />
    <path className="accessory-knit" d="M-15 -5.4Q0 -8.6 15 -5.4L15.4 .6Q0 -2.6 -15.4 .6Z" />
    <g className="accessory-knit-rib">
      <path d="M-10.6 -6.2L-10.8 -.6M-5.4 -7.2L-5.5 -1.6M0 -7.4V-1.8M5.4 -7.2L5.5 -1.6M10.6 -6.2L10.8 -.6" />
      <path d="M-6.6 -11.4Q0 -13.2 6.6 -11.4" />
    </g>
  </g>;
}

function TopHat() {
  return <g className="accessory" data-accessory="top_hat">
    <path className="accessory-knit" d="M-10.4 -2.6L-11.6 -24.4Q-11.6 -25.8 -10 -25.8H10Q11.6 -25.8 11.6 -24.4L10.4 -2.6Z" />
    <path className="accessory-shade" d="M-10.7 -7.4L-10.9 -11.4H10.9L10.7 -7.4Z" />
    <path className="accessory-knit" d="M-18.6 -.6Q-19 -3.8 -12.4 -3.6H12.4Q19 -3.8 18.6 -.6Q17.8 1.2 12.2 .8H-12.2Q-17.8 1.2 -18.6 -.6Z" />
    <path className="accessory-knit-rib" d="M-12.4 -3.6H12.4" />
  </g>;
}

function Cap() {
  return <g className="accessory" data-accessory="cap">
    <path className="accessory-knit" d="M6.6 -3.6Q16.4 -6.4 25.6 -2.6Q27.2 -1.4 25.2 .2Q16.4 1.8 6.4 .2Z" />
    <path className="accessory-knit" d="M-13.4 -1.2Q-14.4 -16.8 0 -17.2Q14.4 -16.8 13.4 -1.2Q0 -4.4 -13.4 -1.2Z" />
    <path className="accessory-knit-rib" d="M0 -17V-3.2M-7 -15.2Q-8.6 -9.4 -8.4 -2.2M7 -15.2Q8.6 -9.4 8.4 -2.2M10.4 -2.6Q12 -1.6 13.2 -1.4" />
    <circle className="accessory-shade" cx="0" cy="-17.6" r="1.8" />
  </g>;
}

function Mortarboard() {
  return <g className="accessory" data-accessory="mortarboard">
    <path className="accessory-knit" d="M-11.6 -8.4V-.4Q0 -3.6 11.6 -.4V-8.4Z" />
    <path className="accessory-knit-rib" d="M-11.6 -6.4Q0 -3.6 11.6 -6.4" />
    <path className="accessory-knit" d="M-22 -10.6L0 -16.8L22 -10.6L0 -4.4Z" />
    <path className="accessory-cord" d="M0 -10.6L15.8 -8.2V2.4" />
    <path className="accessory-trim" d="M14.4 1.6H17.2L18.2 8.4H13.4Z" />
    <circle className="accessory-trim" cx="0" cy="-10.6" r="1.4" />
  </g>;
}

function Crown() {
  return <g className="accessory" data-accessory="crown">
    <path className="accessory-knit" d="M-12.8 .2L-14.6 -15L-7.2 -8.4L0 -18.4L7.2 -8.4L14.6 -15L12.8 .2Q0 -2.4 -12.8 .2Z" />
    <circle className="accessory-knit" cx="-14.6" cy="-16" r="1.8" />
    <circle className="accessory-knit" cx="0" cy="-19.6" r="1.8" />
    <circle className="accessory-knit" cx="14.6" cy="-16" r="1.8" />
    <circle className="accessory-trim" cx="-6.4" cy="-3.8" r="1.3" />
    <circle className="accessory-trim" cx="0" cy="-4.4" r="1.5" />
    <circle className="accessory-trim" cx="6.4" cy="-3.8" r="1.3" />
  </g>;
}

function BowTie() {
  return <g className="accessory" data-accessory="bow_tie">
    <path className="accessory-knit" d="M-2 1.6Q-6.4 -1.8 -10.2 -.8Q-11.8 3 -10.2 6.8Q-6.4 7.8 -2 4.4Z" />
    <path className="accessory-knit" d="M2 1.6Q6.4 -1.8 10.2 -.8Q11.8 3 10.2 6.8Q6.4 7.8 2 4.4Z" />
    <rect className="accessory-knit" x="-2.6" y=".6" width="5.2" height="4.8" rx="1.2" />
    <path className="accessory-knit-rib" d="M-2.6 2.2L-7.6 1.2M-2.6 3.8L-7.6 4.8M2.6 2.2L7.6 1.2M2.6 3.8L7.6 4.8" />
  </g>;
}

function Tie() {
  return <g className="accessory" data-accessory="tie">
    <path className="accessory-knit" d="M-2.2 4.4H2.2L4.2 13.8L0 17.8L-4.2 13.8Z" />
    <path className="accessory-knit" d="M-3.4 -.4H3.4L2.2 4.6H-2.2Z" />
    <path className="accessory-knit-rib" d="M-2.6 7.6L2.8 5.8M-3.4 11.4L3.6 9M-3.4 15L3.8 12.4" />
  </g>;
}

function Bandana() {
  return <g className="accessory" data-accessory="bandana">
    <path className="accessory-knit" d="M-17.4 -4.8Q0 2.2 17.4 -4.8L16.8 .6Q8.4 4.6 0 16.2Q-8.4 4.6 -16.8 .6Z" />
    <path className="accessory-knit-rib" d="M-15.4 .2Q0 5.4 15.4 .2" />
    <g className="accessory-trim">
      <circle cx="-4.4" cy="6.8" r=".9" />
      <circle cx="4.4" cy="6.8" r=".9" />
      <circle cx="0" cy="10.4" r=".9" />
      <circle cx="-9.6" cy="3.6" r=".9" />
      <circle cx="9.6" cy="3.6" r=".9" />
    </g>
  </g>;
}

function StripedScarf() {
  return <g className="accessory" data-accessory="striped_scarf" transform="scale(-1 1)">
    <path className="accessory-knit" d="M-17.5 -6.2Q0 3.2 17.5 -6.2L18.6 -.4Q0 9.4 -18.6 -.4Z" />
    <path className="accessory-knit" d="M5.2 3.4L11.6 3L14.4 15.6Q14.6 16.6 13.6 16.8L8.4 17.6Q7.4 17.7 7.2 16.7Z" />
    <g className="accessory-trim">
      <path d="M-10.6 -2.8L-7.6 -2.2L-8 3.8L-11.2 3Z" />
      <path d="M-1.5 -1.6H1.5L1.5 4.6H-1.5Z" />
      <path d="M7.6 -2.2L10.6 -2.8L11.2 3L8 3.8Z" />
      <path d="M5.9 7.2L12.6 6.6L13.1 9L6.3 9.8Z" />
      <path d="M6.6 12.2L13.6 11.4L14.1 13.8L6.9 14.8Z" />
    </g>
    <path className="accessory-knit-rib" d="M8.6 17.6L8.2 20M10.8 17.3L10.6 19.8M13 17L13.2 19.4" />
  </g>;
}

function Jabot() {
  return <g className="accessory" data-accessory="jabot">
    <path className="accessory-knit" d="M-12.4 -3.8Q0 1.6 12.4 -3.8L12.8 -1Q0 4.6 -12.8 -1Z" />
    <g className="accessory-ruffle">
      <path d="M-2.8 2H2.8L5.2 6.4Q2.6 7.8 0 6.6Q-2.6 7.8 -5.2 6.4Z" />
      <path d="M-3.6 6.2H3.6L6.4 10.8Q3.2 12.4 0 11Q-3.2 12.4 -6.4 10.8Z" />
      <path d="M-4.4 10.6H4.4L7.4 15.4Q3.7 17.2 0 15.6Q-3.7 17.2 -7.4 15.4Z" />
    </g>
    <circle className="accessory-knit" cx="0" cy="2.4" r="1.6" />
  </g>;
}

function BoloTie() {
  return <g className="accessory" data-accessory="bolo_tie">
    <path className="accessory-cord" d="M-11.4 -3.4Q-4.4 2.4 -1 3.6M11.4 -3.4Q4.4 2.4 1 3.6M-1.2 7.4L-2.2 14.6M1.2 7.4L2.2 14.6" />
    <path className="accessory-trim" d="M-3.2 14.2H-1.2L-1.4 17.8Q-2.2 18.4 -3 17.8Z" />
    <path className="accessory-trim" d="M1.2 14.2H3.2L3 17.8Q2.2 18.4 1.4 17.8Z" />
    <ellipse className="accessory-knit" cx="0" cy="5" rx="3.8" ry="4.4" />
    <ellipse className="accessory-trim" cx="0" cy="5" rx="1.8" ry="2.2" />
  </g>;
}

function MedalRibbon() {
  return <>
    <path className="accessory-knit" d="M-10.4 -3.6L-5.8 -4.6L1.4 5.6L-1.4 6.8Z" />
    <path className="accessory-knit" d="M10.4 -3.6L5.8 -4.6L-1.4 5.6L1.4 6.8Z" />
  </>;
}

function SilverMedal() {
  return <g className="accessory" data-accessory="silver_medal">
    <MedalRibbon />
    <circle className="accessory-trim" cx="0" cy="10.6" r="5.8" />
    <circle className="accessory-silver" cx="0" cy="10.6" r="4.4" />
    <circle className="accessory-engraving" cx="0" cy="10.6" r="2.5" />
  </g>;
}

function GoldMedal() {
  return <g className="accessory" data-accessory="gold_medal">
    <MedalRibbon />
    <circle className="accessory-trim" cx="0" cy="10.6" r="5.8" />
    <circle className="accessory-gold" cx="0" cy="10.6" r="4.4" />
    <path className="accessory-trim" d="M0 7.7L.85 9.5L2.8 9.65L1.3 10.9L1.75 12.85L0 11.75L-1.75 12.85L-1.3 10.9L-2.8 9.65L-.85 9.5Z" />
  </g>;
}

function ToothbrushMoustache() {
  return <g className="accessory" data-accessory="toothbrush_moustache">
    <path className="accessory-whisker" d="M-3.6 2.6H3.6Q4.6 2.6 4.6 3.6V4.6Q4.6 5.8 3.4 5.6Q0 5 -3.4 5.6Q-4.6 5.8 -4.6 4.6V3.6Q-4.6 2.6 -3.6 2.6Z" />
  </g>;
}

function HorseshoeMoustache() {
  return <g className="accessory" data-accessory="horseshoe_moustache">
    <path className="accessory-whisker" d="M-5.4 3.2Q0 1.6 5.4 3.2Q7.2 3.8 7 5.8L6.4 10.4Q6.2 10.9 5.8 10.4L4.8 6Q0 5.2 -4.8 6L-5.8 10.4Q-6.2 10.9 -6.4 10.4L-7 5.8Q-7.2 3.8 -5.4 3.2Z" />
  </g>;
}

function CurledMoustache() {
  return <g className="accessory" data-accessory="curled_moustache">
    <path className="accessory-whisker" d="M0 3Q-3 2 -6 3.4Q-9.4 5.2 -11.6 3.4Q-13 2 -12 .4Q-11 1.8 -9.8 1.6Q-7.6 .6 -4.8 1.2Q-2 1.8 0 3Q2 1.8 4.8 1.2Q7.6 .6 9.8 1.6Q11 1.8 12 .4Q13 2 11.6 3.4Q9.4 5.2 6 3.4Q3 2 0 3Z" />
  </g>;
}

function Sideburns() {
  return <g className="accessory" data-accessory="sideburns">
    <path className="accessory-whisker" d="M-21.4 -18.4Q-25.8 -14.2 -29.4 -6.8L-28.2 -5.2L-27.2 -6.6L-26 -5.4Q-24.6 -11.8 -19.4 -16.8Z" />
    <path className="accessory-whisker" d="M21.4 -18.4Q25.8 -14.2 29.4 -6.8L28.2 -5.2L27.2 -6.6L26 -5.4Q24.6 -11.8 19.4 -16.8Z" />
  </g>;
}

const accessoryArt: Record<string, { name: string; art: ReactNode }> = {
  knitted_scarf: { name: 'Knitted scarf', art: <KnittedScarf /> },
  round_glasses: { name: 'Round glasses', art: <RoundGlasses /> },
  half_moon_glasses: { name: 'Half-moon glasses', art: <HalfMoonGlasses /> },
  sunglasses: { name: 'Sunglasses', art: <Sunglasses /> },
  monocle: { name: 'Monocle', art: <Monocle /> },
  beret: { name: 'Beret', art: <Beret /> },
  knit_beanie: { name: 'Knit beanie', art: <KnitBeanie /> },
  top_hat: { name: 'Top hat', art: <TopHat /> },
  cap: { name: 'Cap', art: <Cap /> },
  mortarboard: { name: 'Mortarboard', art: <Mortarboard /> },
  crown: { name: 'Crown', art: <Crown /> },
  bow_tie: { name: 'Bow tie', art: <BowTie /> },
  tie: { name: 'Tie', art: <Tie /> },
  bandana: { name: 'Bandana', art: <Bandana /> },
  striped_scarf: { name: 'Striped scarf', art: <StripedScarf /> },
  jabot: { name: 'Jabot', art: <Jabot /> },
  bolo_tie: { name: 'Bolo tie', art: <BoloTie /> },
  silver_medal: { name: 'Silver medal', art: <SilverMedal /> },
  gold_medal: { name: 'Gold medal', art: <GoldMedal /> },
  toothbrush_moustache: { name: 'Toothbrush moustache', art: <ToothbrushMoustache /> },
  horseshoe_moustache: { name: 'Horseshoe moustache', art: <HorseshoeMoustache /> },
  curled_moustache: { name: 'Curled moustache', art: <CurledMoustache /> },
  sideburns: { name: 'Sideburns', art: <Sideburns /> },
};

function dressed(equipped: Partial<Record<AccessorySlot, string>>, tryingOn: Partial<Record<AccessorySlot, string>> = {}): FoxAccessories {
  const layers: FoxAccessories = {};
  for (const slot of ACCESSORY_SLOTS) {
    const trying = tryingOn[slot];
    const id = equipped[slot];
    if (trying && accessoryArt[trying]) layers[slot] = <g className="accessory-try-on">{accessoryArt[trying].art}</g>;
    else if (id && accessoryArt[id]) layers[slot] = accessoryArt[id].art;
  }
  return layers;
}

export function DressedCompanion({ equipped, tryingOn, className }: { equipped: Partial<Record<AccessorySlot, string>>; tryingOn?: Partial<Record<AccessorySlot, string>>; className?: string }) {
  return <Fox className={className ? `companion-fox ${className}` : 'companion-fox'} accessories={dressed(equipped, tryingOn)} />;
}

export function accessoryName(id: string) {
  return accessoryArt[id]?.name ?? id;
}

export function AccessoryPreview({ id, slot }: { id: string; slot: AccessorySlot }) {
  const art = accessoryArt[id]?.art;
  return <Fox className="companion-fox wardrobe-accessory-fox" accessories={art ? { [slot]: art } : {}} />;
}

export function CompanionLoader({ size }: { size?: 'large' | 'small' }) {
  const companion = useCompanion();
  return <FoxLoader size={size} accessories={companion ? dressed(companion.equipped) : undefined} />;
}

export function SidebarCompanion() {
  const companion = useCompanion();
  useEffect(() => () => resetCompanion(), []);
  if (!companion) return <span className="sidebar-companion sidebar-companion-loading" aria-hidden="true" />;
  return <span className="sidebar-companion" data-ui="sidebar-companion" role="img" aria-label={companionLabel(companion)}>
    <DressedCompanion equipped={companion.equipped} />
  </span>;
}

function CompanionNameForm({ companion }: { companion: Companion }) {
  const online = useOnlineStatus();
  const toast = useToast();
  const [value, setValue] = useState(companion.name ?? '');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (value.trim().length > COMPANION_NAME_LIMIT) {
      setNotice(`A Companion name can be at most ${COMPANION_NAME_LIMIT} characters.`);
      return;
    }
    setNotice('');
    setSaving(true);
    const result = await setCompanionName(value);
    setSaving(false);
    if ('error' in result) {
      setNotice(result.error);
      return;
    }
    setValue(result.companion.name ?? '');
    toast.success(result.companion.name ? `Your Companion is now called ${result.companion.name}.` : 'Your Companion no longer has a name.');
  }

  const unchanged = value.trim() === (companion.name ?? '');
  const describedBy = ['companion-name-hint', notice ? 'companion-name-notice' : ''].filter(Boolean).join(' ');

  return <form className="companion-name-form" data-ui="companion-name-form" onSubmit={submit} noValidate>
    <label htmlFor="companion-name">Companion name</label>
    <div className="companion-name-row">
      <input id="companion-name" name="companion-name" value={value} maxLength={COMPANION_NAME_LIMIT} autoComplete="off" placeholder="No name yet" aria-invalid={Boolean(notice)} aria-describedby={describedBy} onChange={(event) => setValue(event.target.value)} />
      <button className="secondary-button" type="submit" disabled={saving || !online || unchanged}>{saving ? 'Saving…' : 'Save name'}</button>
    </div>
    <p className="companion-name-hint" id="companion-name-hint">Optional. Leave it empty to keep your fox unnamed.</p>
    {notice && <p className="form-notice error" role="alert" id="companion-name-notice">{notice}</p>}
  </form>;
}

function WardrobeAccessory({ accessory, busy, online, onToggle }: { accessory: Accessory; busy: boolean; online: boolean; onToggle: (accessory: Accessory) => void }) {
  const name = accessoryName(accessory.id);
  const preview = <AccessoryPreview id={accessory.id} slot={accessory.slot} />;

  if (!accessory.owned) return <li className="wardrobe-accessory" data-ui="wardrobe-accessory" data-state="locked">
    <span className="wardrobe-accessory-preview" aria-hidden="true">{preview}</span>
    <span className="wardrobe-accessory-text">
      <span className="wardrobe-accessory-name">{name}</span>
      <span className="wardrobe-accessory-source">Unlocks at {accessorySource(accessory)}</span>
    </span>
  </li>;

  return <li className="wardrobe-accessory-item">
    <button className="wardrobe-accessory" data-ui="wardrobe-accessory" data-state={accessory.equipped ? 'worn' : 'owned'} type="button" aria-pressed={accessory.equipped} disabled={busy || !online} onClick={() => onToggle(accessory)}>
      <span className="wardrobe-accessory-preview" aria-hidden="true">{preview}</span>
      <span className="wardrobe-accessory-text">
        <span className="wardrobe-accessory-name">{name}</span>
        <span className="wardrobe-accessory-source">{accessory.family === null ? 'Starter' : `From ${accessorySource(accessory)}`}</span>
      </span>
      <span className="wardrobe-accessory-state">{accessory.equipped ? 'Worn' : 'Put on'}</span>
    </button>
  </li>;
}

export function CompanionWardrobe() {
  const companion = useCompanion();
  const online = useOnlineStatus();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function toggle(accessory: Accessory) {
    const name = accessoryArt[accessory.id].name;
    setBusy(true);
    const result = accessory.equipped ? await unequipAccessory(accessory.slot) : await equipAccessory(accessory.id);
    setBusy(false);
    if ('error' in result) toast.error(`${name} could not be ${accessory.equipped ? 'taken off' : 'put on'}. ${result.error}`);
  }

  if (!companion) return <section className="profile-companion" data-ui="profile-companion" aria-labelledby="profile-companion-heading">
    <h2 id="profile-companion-heading">Companion</h2>
    <div className="skeleton profile-companion-skeleton" aria-hidden="true" />
  </section>;

  const slots = ACCESSORY_SLOTS.map((slot) => ({ slot, accessories: companion.accessories.filter((accessory) => accessory.slot === slot && accessoryArt[accessory.id]) })).filter(({ accessories }) => accessories.length > 0);

  return <section className="profile-companion" data-ui="profile-companion" aria-labelledby="profile-companion-heading">
    <h2 id="profile-companion-heading">Companion</h2>
    <div className="profile-companion-stage">
      <span className="companion-preview" data-ui="companion-preview" role="img" aria-label={companionLabel(companion)}>
        <DressedCompanion equipped={companion.equipped} />
      </span>
      <CompanionNameForm companion={companion} key={companion.name ?? ''} />
    </div>
    <div className="wardrobe" data-ui="wardrobe">
      {slots.map(({ slot, accessories }) => <div className="wardrobe-slot" key={slot}>
        <h3 id={`wardrobe-slot-${slot}`}>{ACCESSORY_SLOT_NAMES[slot]}</h3>
        <ul className="wardrobe-accessories" aria-labelledby={`wardrobe-slot-${slot}`}>
          {accessories.map((accessory) => <WardrobeAccessory accessory={accessory} busy={busy} key={accessory.id} online={online} onToggle={(next) => void toggle(next)} />)}
        </ul>
      </div>)}
    </div>
    <p className="profile-companion-note">Each slot holds one Accessory. Apart from the starter scarf, every Accessory comes from an Achievement, and every one stays yours for good.{!online && ' You are offline, so changes to your Companion wait for a connection.'}</p>
  </section>;
}
