export const MAX_TASTE_PROFILE = 2400;

const list = value => Array.isArray(value) ? value : [];

function excerpt(value, limit) {
  const text = typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '';
  if (text.length <= limit) return text;
  const cutoff = text.lastIndexOf(' ', limit - 1);
  return text.slice(0, cutoff > limit * .7 ? cutoff : limit - 1).trimEnd() + '…';
}

function cuesFor(work, experience) {
  const genres = work.genres ?? work.sourceMetadata?.genres;
  return [...new Set([
    ...list(genres), ...list(experience.tags), ...list(experience.moods),
    experience.pace && experience.pace + ' pace',
    experience.viewingLanguage || experience.edition?.language,
  ].map(value => excerpt(value, 34)).filter(Boolean))];
}

function commonCues(entries) {
  const counts = new Map();
  for (const entry of entries) {
    const seen = new Set();
    for (const cue of entry.cues) {
      const key = cue.normalize('NFKC').toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const term = counts.get(key) || { cue, count: 0 };
      term.count++;
      counts.set(key, term);
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count).slice(0, 5).map(term => term.cue).join(', ');
}

function describe(entry) {
  const { work, experience, rating, favourite, review, passage, cues } = entry;
  let description = [
    excerpt(work.title, 72), excerpt(work.creator, 45), work.type,
    rating == null ? '' : rating + '/5', favourite ? 'favourite' : '',
    experience.status === 'dnf' ? 'did not finish' : '',
    experience.status === 'in-progress' ? 'in progress' : '',
    experience.repeat ? 'repeat' : '',
  ].filter(Boolean).join(' · ');
  if (cues.length) description += ' — ' + cues.slice(0, 3).join(', ');
  if (review) description += '\n  Review: ' + review;
  if (passage) {
    description += '\n  Saved passage: ' + passage.text;
    if (passage.note) description += ' (note: ' + passage.note + ')';
  }
  return description;
}

export function buildTasteProfile({ works, experiences }, medium, reviewText) {
  const byId = new Map(works.map(work => [work.id, work]));
  const entries = [];
  for (const experience of experiences) {
    const work = byId.get(experience.workId);
    if (!work || experience.status === 'planned') continue;
    const numericRating = Number(experience.rating);
    const rating = experience.rating != null && experience.rating !== '' &&
      Number.isFinite(numericRating) && numericRating >= 0 && numericRating <= 5 ? numericRating : null;
    const passages = list(experience.quotes).map(value => ({
      text: excerpt(typeof value === 'string' ? value : value?.text || value?.quote, 85),
      note: excerpt(value?.note || value?.context, 55),
      featured: Boolean(value?.featured || value?.presentation),
    })).filter(value => value.text);
    entries.push({
      work, experience, rating,
      favourite: Boolean(work.liked || experience.yearFavourite),
      review: excerpt(reviewText(experience.review), 130),
      passage: passages.find(value => value.featured) || passages[0],
      cues: cuesFor(work, experience),
      date: experience.endDate || experience.startDate || '',
    });
  }
  if (!entries.length) return '';

  const positive = entry => entry.experience.status !== 'dnf' && (entry.favourite || entry.rating >= 4);
  const caution = entry => entry.experience.status === 'dnf' || (entry.rating != null && entry.rating <= 2);
  const sameMedium = entries.filter(entry => entry.work.type === medium);
  const otherMedia = entries.filter(entry => entry.work.type !== medium);
  const lines = [];
  for (const [label, group] of [[medium + ' history', sameMedium], ['Other media', otherMedia]]) {
    if (!group.length) continue;
    const liked = group.filter(positive), lower = group.filter(caution);
    const likedCues = commonCues(liked), lowerCues = commonCues(lower);
    const otherCues = commonCues(group.filter(entry => !positive(entry) && !caution(entry)));
    lines.push(label + ': ' + group.length + ' logged · ' + liked.length + ' highly rated or favourited · ' + lower.length + ' low-rated or unfinished');
    if (likedCues) lines.push('Often in favourites or high ratings: ' + likedCues + '.');
    if (lowerCues) lines.push('Often in low ratings or unfinished entries: ' + lowerCues + '.');
    if (otherCues) lines.push('Other recurring interests: ' + otherCues + '.');
  }

  const examples = [...entries].sort((a, b) =>
    Number(b.work.type === medium) - Number(a.work.type === medium) ||
    Number(Boolean(b.review || b.passage)) - Number(Boolean(a.review || a.passage)) ||
    b.date.localeCompare(a.date),
  );
  const included = new Set();
  const addExample = predicate => {
    const entry = examples.find(candidate => !included.has(candidate.work.id) && predicate(candidate));
    if (!entry) return;
    included.add(entry.work.id);
    const line = describe(entry);
    if (lines.join('\n').length + line.length + 2 <= MAX_TASTE_PROFILE) lines.push('', line);
  };
  addExample(positive);
  addExample(caution);
  addExample(entry => Boolean(entry.review));
  addExample(entry => Boolean(entry.passage));
  addExample(entry => entry.work.type !== medium && Boolean(entry.review || entry.passage));
  if (!included.size) addExample(() => true);
  return lines.join('\n');
}
