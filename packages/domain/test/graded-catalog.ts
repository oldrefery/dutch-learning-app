import type { CatalogExchange } from '../src/grammar/catalog-store'
export const id = '12345678-0000-4000-8000-000000000001'
export const other = '12345678-0000-4000-8000-000000000002'
export const scene = {
  id: 'home',
  role: 'lesson',
  format: 'word',
  requires: [],
  helpers: [],
  options: [],
  instruction: 'Вставьте слово',
  cue: 'Я дома.',
  prompt: 'Ik ___ thuis.',
  why: 'С ik пишем ben.',
  answers: [['ben']],
}
export const edition = {
  edition: id,
  entry_id: other,
  revision_id: '12345678-0000-4000-8000-000000000003',
  content_hash: 'a'.repeat(64),
  goal: 'test',
  pin: { lemma: 'zijn', ru: 'быть', en: 'to be' },
  language: 'ru',
  step: 'A1.1',
  scope_version: '7.1.0',
  target: 'present',
  scenes: [
    scene,
    {
      ...scene,
      id: 'school',
      role: 'independent',
      cue: 'Я в школе.',
      prompt: 'Ik ___ op school.',
    },
  ],
}
export function catalogReply({
  p_known,
  p_user_id,
}: Parameters<CatalogExchange>[0]) {
  return {
    owner: p_user_id,
    language: 'ru',
    version: 2,
    ttl: 3600,
    progress: [],
    active: [id],
    changed: p_known.includes(id) ? [] : [edition],
  }
}
