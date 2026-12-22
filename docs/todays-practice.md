# Today’s practice

Collections offers a short plan after the first review. New learners keep the first lesson and quick review. Regular review and manual practice stay available independently.

## Scheduling

- Start with up to eight due article, preposition and spelling mistakes. Use the same priority and rotation as My mistakes. Personal practice uses introductory contexts and leaves the weekly transfer check separate.
- Reconstruct the shortlist from history before the learner’s local day. Remove today’s attempts, including hints and reveals, without refilling the shortlist. Mistakes become eligible again on a later day under the existing 1, 3 and 7 day schedule.
- Offer due reviews up to the daily goal, at most ten per block. A target of 20 splits into two blocks. Time is an estimate of 30 seconds per question or card. Short queues stay short.
- Only saved review assessments count towards the card goal. Completed exercises do not change card scheduling. The next visit recalculates outstanding work from saved answers and current due cards. Unsubmitted text is not restored. Synced answers follow the account. Offline work remains on its original device until synced.
- Mobile keeps an open review ahead of starting another one. After completion, return to Collections to see the next block. The web summary offers the next block directly. When caught up, practice remains optional.

## Delivery and measurement

Apply `20261222152000_daily_practice_events.sql` before releasing the clients. The migration is additive. It does not update card content, review history, or practice results. A failed telemetry call does not block learning.

Count distinct accounts by local day and platform in `private.daily_practice_events`. Each action records its first occurrence for that combination. The target is a snapshot. These are best-effort user-day signals, not session totals or notification delivery receipts. An open records entry from a reminder. Use the saved review events and target for actual card progress. Do not infer completion of the full plan from a single finished block.

```sql
select day, platform, action, count(distinct owner_id) as learners
from private.daily_practice_events
where day >= current_date - 7 and day < current_date
group by day, platform, action
order by day, platform, action;
```

Check empty, partial and longer queues, a hint and a missed spelling, interruption during feedback, account change, and the next local day. Check that the ordinary review still opens independently, including during a network failure.
