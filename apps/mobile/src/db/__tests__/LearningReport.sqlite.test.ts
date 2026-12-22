import { DatabaseSync } from 'node:sqlite'
import { localActivitySql } from '@/services/learningInsights'
jest.mock('@/services/prepositionExchange', () => ({}))
jest.mock('@/services/dailyGoal', () => ({}))
jest.mock('@/db/initDB')
test('device report isolates users, includes old history and keeps first delayed result despite retries', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`CREATE TABLE effective_review_events(user_id,word_id,event_id,reviewed_at,review_date,review_mode,assessment);
 INSERT INTO effective_review_events VALUES
 ('a','x',1,'2025-01-01',null,'meaning-recall','good'),
 ('a','x',2,'2026-03-20',null,'meaning-recall','easy'),
 ('a','x',3,'2026-03-27T09:00:00','2026-03-28','dutch-production','again'),
 ('a','x',4,'2026-03-28T15:00:00','2026-03-28','dutch-production','good'),
 ('a','y',5,'2026-03-21',null,'recognition','easy'),
 ('a','y',6,'2026-03-28',null,'recognition','good'),
 ('a','z',7,'2026-03-29',null,'recognition','easy'),
 ('b','q',8,'2026-03-28',null,'meaning-recall','good');`)
    const day = '2026-03-28'
    expect(db.prepare(localActivitySql).all('a', day, day, day)).toEqual([
      { day: '2026-03-20', reviews: 1, started: 0, checked: 0, remembered: 0 },
      { day: '2026-03-21', reviews: 1, started: 1, checked: 0, remembered: 0 },
      { day, reviews: 2, started: 0, checked: 1, remembered: 0 },
    ])
  } finally {
    db.close()
  }
})
