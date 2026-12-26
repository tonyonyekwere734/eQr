export default function Poster({
  children, height = 196, radius = 28,
}: { children?: React.ReactNode; height?: number; radius?: number }) {
  return (
    <div className="poster" style={{ height, borderRadius: radius }}>
      <div className="sun" aria-hidden="true" />
      <div className="poster-body">{children}</div>
    </div>
  );
}
