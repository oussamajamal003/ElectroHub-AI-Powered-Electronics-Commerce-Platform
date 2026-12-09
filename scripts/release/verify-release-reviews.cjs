'use strict';

function currentHeadApprovals(reviews, headSha) {
  if (!Array.isArray(reviews) || !/^[a-f0-9]{40}$/.test(headSha || '')) {
    throw new Error('pull request reviews and a full current-head SHA are required');
  }
  const latestByReviewer = new Map();
  for (const review of reviews) {
    const login = review?.user?.login;
    if (review?.commit_id === headSha && typeof login === 'string' && login) {
      latestByReviewer.set(login, review.state);
    }
  }
  return [...latestByReviewer.values()].filter((state) => state === 'APPROVED').length;
}

function assertCurrentHeadApprovals(reviews, headSha, minimum = 2) {
  const count = currentHeadApprovals(reviews, headSha);
  if (!Number.isInteger(minimum) || minimum < 1) throw new Error('minimum approvals must be a positive integer');
  if (count < minimum) throw new Error(`protected change requires ${minimum} current-head approvals; found ${count}`);
  return count;
}

module.exports = { currentHeadApprovals, assertCurrentHeadApprovals };
