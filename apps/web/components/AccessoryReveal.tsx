'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useModalDialog } from '../hooks/useModalDialog';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { accessorySource, equipAccessory, markAccessoriesRevealed, readUnrevealedAccessories, useCompanion, type AccessorySlot, type UnrevealedAccessory } from '../lib/companion';
import { AccessoryPreview, accessoryName, DressedCompanion } from './Companion';

export const lessonStreakMomentMs = 1400;

function latestPerSlot(accessories: UnrevealedAccessory[]) {
  const slots: Partial<Record<AccessorySlot, string>> = {};
  for (const accessory of accessories) slots[accessory.slot] = accessory.id;
  return slots;
}

export function LessonAccessoryReveal({ accessories }: { accessories: UnrevealedAccessory[] }) {
  const companion = useCompanion();
  const online = useOnlineStatus();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const tryingOn = useMemo(() => latestPerSlot(accessories), [accessories]);
  const single = accessories.length === 1;
  const wearing = companion !== null && Object.entries(tryingOn).every(([slot, id]) => companion.equipped[slot as AccessorySlot] === id);

  useEffect(() => {
    void markAccessoriesRevealed(accessories.map((accessory) => accessory.id)).catch(() => undefined);
  }, [accessories]);

  async function putOn() {
    setSaving(true);
    setError('');
    for (const id of Object.values(tryingOn)) {
      const result = await equipAccessory(id);
      if ('error' in result) {
        setError(`${accessoryName(id)} could not be put on. ${result.error}`);
        break;
      }
    }
    setSaving(false);
  }

  return <section className="accessory-reveal" data-ui="accessory-reveal" aria-labelledby="accessory-reveal-heading">
    <span className="accessory-reveal-fox" aria-hidden="true">
      <DressedCompanion equipped={companion?.equipped ?? {}} tryingOn={tryingOn} />
    </span>
    <div className="accessory-reveal-text">
      <h2 id="accessory-reveal-heading">{single ? 'New Accessory!' : 'New Accessories!'}</h2>
      <ul className="accessory-reveal-list">
        {accessories.map((accessory) => <li key={accessory.id}>
          <span className="accessory-reveal-name">{accessoryName(accessory.id)}</span>
          <span className="accessory-reveal-source">From {accessorySource(accessory)}</span>
        </li>)}
      </ul>
      {wearing
        ? <p className="accessory-reveal-worn">{single ? 'Your Companion is wearing it.' : 'Your Companion is wearing them.'}</p>
        : <button className="secondary-button" type="button" disabled={saving || !online || companion === null} onClick={() => void putOn()}>{saving ? 'Putting on…' : 'Put on'}</button>}
      {error && <p className="form-notice error" role="alert">{error}</p>}
    </div>
  </section>;
}

function CatchUpDialog({ accessories, onClose }: { accessories: UnrevealedAccessory[]; onClose: () => void }) {
  const dialogRef = useModalDialog();

  return <dialog className="collection-dialog accessory-catch-up" data-ui="accessory-catch-up" ref={dialogRef} aria-labelledby="accessory-catch-up-heading" aria-describedby="accessory-catch-up-description" onCancel={(event) => { event.preventDefault(); onClose(); }} onClose={onClose}>
    <h2 id="accessory-catch-up-heading">Accessories you already earned</h2>
    <p id="accessory-catch-up-description">Your past Achievements filled your Companion&apos;s wardrobe. Put any of them on from your profile.</p>
    <ul className="accessory-catch-up-list">
      {accessories.map((accessory) => <li className="accessory-catch-up-item" data-ui="catch-up-accessory" key={accessory.id}>
        <span className="wardrobe-accessory-preview" aria-hidden="true"><AccessoryPreview id={accessory.id} slot={accessory.slot} /></span>
        <span className="wardrobe-accessory-text">
          <span className="wardrobe-accessory-name">{accessoryName(accessory.id)}</span>
          <span className="wardrobe-accessory-source">From {accessorySource(accessory)}</span>
        </span>
      </li>)}
    </ul>
    <div className="collection-dialog-actions">
      <button className="primary-button" type="button" onClick={onClose}>Done</button>
      <Link className="secondary-button" href="/profile" onClick={onClose}>Open wardrobe</Link>
    </div>
  </dialog>;
}

export function AccessoryCatchUp() {
  const [accessories, setAccessories] = useState<UnrevealedAccessory[]>([]);

  useEffect(() => {
    let cancelled = false;
    readUnrevealedAccessories().then((unrevealed) => {
      const retroactive = unrevealed.filter((accessory) => accessory.retroactive);
      if (cancelled || retroactive.length === 0) return;
      setAccessories(retroactive);
      return markAccessoriesRevealed(retroactive.map((accessory) => accessory.id));
    }).catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  if (accessories.length === 0) return null;
  return <CatchUpDialog accessories={accessories} onClose={() => setAccessories([])} />;
}
