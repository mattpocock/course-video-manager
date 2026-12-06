import { Option, Schema } from "effect";
import { atom, type Signal } from "tldraw";
import { getVideoPath } from "@/lib/video-helpers";
import { httpRequest } from "@/packages/http";
import { staleWriteMessage } from "@/services/stale-write-message";

export interface PlanningVideo {
  id: string;
  title: string;
}

export type VideosByLesson = Readonly<Record<string, readonly PlanningVideo[]>>;

export interface AddVideoRequest {
  lessonId: string;
  title: string;
}

export type LessonVideos = {
  byLesson: Signal<VideosByLesson>;
  of: (lessonId: string) => readonly PlanningVideo[];
  adopt: (database: VideosByLesson) => void;
  add: (lessonId: string, video: PlanningVideo) => void;
  requestAdd: (lessonId: string) => void;
};

const NONE: readonly PlanningVideo[] = [];

export function createLessonVideos(
  initial: VideosByLesson,
  onAddRequested: (request: AddVideoRequest) => void
): LessonVideos {
  const byLesson = atom<VideosByLesson>("planning-diagram: lesson videos", {
    ...initial,
  });
  const of = (lessonId: string) => byLesson.get()[lessonId] ?? NONE;
  return {
    byLesson,
    of,
    requestAdd: (lessonId) =>
      onAddRequested({
        lessonId,
        title: getVideoPath({
          videoCount: of(lessonId).length,
          hasExplainerFolder: false,
        }),
      }),
    adopt: (database) => {
      byLesson.set({ ...database });
    },
    add: (lessonId, video) => {
      const current = byLesson.get();
      const videos = current[lessonId] ?? NONE;
      if (videos.some((v) => v.id === video.id)) return;
      byLesson.set({
        ...current,
        [lessonId]: [...videos, video].sort((a, b) =>
          a.title.localeCompare(b.title)
        ),
      });
    },
  };
}

const Created = Schema.Struct({ videoId: Schema.String });

export type AddVideoAnswer =
  { ok: true; video: PlanningVideo } | { ok: false; refused: string };

export async function addLessonVideo(
  lessonId: string,
  title: string
): Promise<AddVideoAnswer> {
  const body = new FormData();
  body.set("title", title);
  const response = await httpRequest(
    `/api/lessons/${encodeURIComponent(lessonId)}/add-video`,
    { method: "POST", body }
  );
  const answer: unknown = await response.json().catch(() => null);
  if (response.ok) {
    const created = Schema.decodeUnknownOption(Created)(answer);
    if (Option.isSome(created)) {
      return { ok: true, video: { id: created.value.videoId, title } };
    }
  }
  if (response.status === 404) {
    return { ok: false, refused: staleWriteMessage("Lesson") };
  }
  if (response.status === 409 && typeof answer === "string") {
    return { ok: false, refused: answer };
  }
  throw new Error(`Adding the Video failed (${response.status})`);
}
