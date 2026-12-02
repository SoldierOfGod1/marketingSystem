/**
 * Pictures drawn by hand for a Short's frames. A file named
 * video/pictures/<slug>-s<segment>-<frame>.png takes the place of that
 * frame's emoji; a frame with no file keeps its emoji, so a week can go out
 * with only some of its pictures drawn.
 */
export function withDrawn(short, slug, has) {
  const name = (i, k) => `s${i}-${k}`;
  const drawn = (f, i, k) => Boolean(f.emoji) && has(`${slug}-${name(i, k)}.png`);
  const segments = short.segments.map((seg, i) => ({
    ...seg,
    frames: seg.frames.map((f, k) => (drawn(f, i, k) ? { ...f, picture: name(i, k) } : f)),
  }));
  const names = short.segments.flatMap((seg, i) => seg.frames.flatMap((f, k) => (drawn(f, i, k) ? [name(i, k)] : [])));
  const pictures = { ...short.pictures, ...Object.fromEntries(names.map((n) => [n, {}])) };
  return names.length ? { ...short, segments, pictures } : short;
}
