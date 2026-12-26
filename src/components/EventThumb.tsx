export default function EventThumb({ cover, size = 56 }: { cover?: string | null; size?: number }) {
  return (
    <div className="thumb" style={{ width: size, height: size }}>
      {cover ? <img src={cover} alt="" loading="lazy" /> : <span className="thumb-art" aria-hidden="true" />}
    </div>
  );
}
