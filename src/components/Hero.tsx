// A big, photo-led header. Uses the event's cover photo, or the sunset artwork when there is none.
export default function Hero({
  cover, height = 320, radius = 32, badge, children,
}: { cover?: string | null; height?: number; radius?: number; badge?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className={cover ? "hero" : "hero poster"} style={{ height, borderRadius: radius }}>
      {cover ? (
        <>
          <img className="hero-img" src={cover} alt="" />
          <div className="hero-shade" />
        </>
      ) : (
        <div className="sun" aria-hidden="true" />
      )}
      {badge}
      <div className="hero-body">{children}</div>
    </div>
  );
}
