import { appendEvent, transact } from './ledger.mjs';
import { currentLedger } from './scheduler.mjs';
import { complete, insert, take, taskById } from './transitions.mjs';
import { REVIEW_EXPERTS, REVIEW_VERDICTS } from './schema.mjs';

function reviewById(ledger, id) {
  const review = ledger.reviews.find(item => item.id === id);
  if (!review) throw new Error('Unknown review: ' + id);
  return review;
}

export function listExperts() { return REVIEW_EXPERTS.map(expert => ({ ...expert })); }

export function startReview(cwd, input = {}) {
  return transact(cwd, ledger => {
    const id = 'REVIEW-' + String(ledger.nextReviewNumber++).padStart(3, '0');
    const timestamp = new Date().toISOString();
    const review = {
      id, title: String(input.title || 'Swarm review').trim(), base: input.base || null, head: input.head || null,
      status: 'running', createdAt: timestamp, updatedAt: timestamp, experts: [],
    };
    ledger.reviews.push(review);
    appendEvent(ledger, { type: 'review-started', reviewId: id });
    for (const expert of REVIEW_EXPERTS) {
      const task = insert(ledger, {
        title: review.title + ': ' + expert.name, description: 'Review focus: ' + expert.focus,
        priority: 'P0', role: 'reviewer-cso', reviewId: id, expertId: expert.id,
      });
      review.experts.push({ id: expert.id, taskId: task.id, status: 'queued', verdict: null, summary: '', evidence: [] });
    }
    return review;
  });
}

// The batch is created atomically. Repeated calls retrieve the same nine tasks.
export function materializeReviewTasks(cwd, reviewId) {
  const ledger = currentLedger(cwd);
  const review = reviewById(ledger, reviewId);
  return { review, tasks: review.experts.map(slot => taskById(ledger, slot.taskId)) };
}

export function getReview(cwd, id) { return reviewById(currentLedger(cwd), id); }
export function listReviews(cwd) { return currentLedger(cwd).reviews.reverse(); }

export function reportReview(cwd, input) {
  const verdict = String(input.verdict || '').toUpperCase();
  if (!REVIEW_VERDICTS.includes(verdict)) throw new Error('Review verdict must be ' + REVIEW_VERDICTS.join(', '));
  return transact(cwd, ledger => {
    const review = reviewById(ledger, input.reviewId);
    const slot = review.experts.find(item => item.id === input.expertId);
    if (!slot) throw new Error('Unknown expert: ' + input.expertId);
    const task = taskById(ledger, slot.taskId);
    if (task.status === 'queued') take(ledger, task, input);
    const status = { PASS: 'done', FINDINGS: 'failed', BLOCKED: 'blocked' }[verdict];
    complete(ledger, task, { ...input, status }, verdict);
    appendEvent(ledger, { type: 'review-expert-reported', reviewId: review.id, expertId: slot.id, verdict });
    return review;
  });
}

export function reviewGate(cwd, reviewId) {
  return transact(cwd, ledger => {
    const review = reviewById(ledger, reviewId);
    const matching = verdict => review.experts.filter(expert => expert.verdict === verdict).map(expert => expert.id);
    const pending = matching(null);
    const findings = matching('FINDINGS');
    const blocked = matching('BLOCKED');
    const ok = matching('PASS').length === REVIEW_EXPERTS.length;
    const reason = [
      pending.length && pending.length + ' expert(s) pending',
      findings.length && findings.length + ' expert(s) reported findings',
      blocked.length && blocked.length + ' expert(s) blocked',
    ].filter(Boolean).join('; ');
    review.status = ok ? 'passed' : (pending.length ? 'running' : 'failed');
    review.updatedAt = new Date().toISOString();
    review.gate = { ok, reason, checkedAt: review.updatedAt };
    appendEvent(ledger, { type: 'review-gate', reviewId, ok, reason });
    return { ok, reviewId, reason, pending, findings, blocked };
  });
}
