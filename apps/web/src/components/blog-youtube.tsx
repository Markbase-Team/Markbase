import { youtubeEmbedUrl, youtubeWatchUrl, type BlogYouTube } from "@/lib/blog";

// Someone else's YouTube video in a post: the privacy-enhanced player, loaded
// only when scrolled near, with a caption that says whose video it is and a
// link to watch it on YouTube. An id that isn't one renders nothing, so a typo
// in a post entry can't put a broken player on the page.

export function BlogYouTubeEmbed({ video }: { video: BlogYouTube }) {
  const src = youtubeEmbedUrl(video.id);
  if (!src) return null;
  return (
    <figure>
      <iframe
        className="aspect-video w-full rounded-[28px] bg-zinc-100"
        src={src}
        title={video.title}
        loading="lazy"
        allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        referrerPolicy="strict-origin-when-cross-origin"
        allowFullScreen
      />
      <figcaption className="mt-3 max-w-3xl text-sm leading-relaxed text-zinc-600">
        {video.caption}{" "}
        <a
          href={youtubeWatchUrl(video.id)}
          className="font-medium text-zinc-900 underline decoration-[#e5ff6e] decoration-2 underline-offset-4"
        >
          Watch on YouTube
        </a>
      </figcaption>
    </figure>
  );
}
