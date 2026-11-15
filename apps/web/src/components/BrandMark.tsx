/**
 * The AiKhane mark: a speech bubble with a face, drawn on a 30° grid. The left eye and the slanted cut are holes (the
 * page shows through); the right eye is signal red and carries data-accent, so a parent that turns the mark red can
 * turn the eye black.
 */
export const BRAND_MARK = {
  width: 156,
  height: 135,
  body: "M0 0L52 30L104 0L130 15L156 0V90L130 105V135L104 120L78 135L0 90ZM104 30L130 45V75L78 105L52 90ZM26 45L52 60L26 75Z",
  eye: "M114 45V75L89 60Z",
};

export function BrandMark({ height = 16, className, label }: { height?: number; className?: string; label?: string }) {
  return (
    <svg
      viewBox={`0 0 ${BRAND_MARK.width} ${BRAND_MARK.height}`}
      width={(height * BRAND_MARK.width) / BRAND_MARK.height}
      height={height}
      className={className}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <path d={BRAND_MARK.body} fill="currentColor" fillRule="evenodd" />
      <path d={BRAND_MARK.eye} fill="var(--red)" data-accent />
    </svg>
  );
}
