import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "vitest-browser-react/pure";
import { page, userEvent } from "@vitest/browser/context";
import { createMemoryRouter, RouterProvider, useParams } from "react-router";
import { NameYourBranch } from "./name-your-branch";

let sent: { path: string; name: FormDataEntryValue | null }[] = [];
let answer: () => Response;

beforeEach(async () => {
  await page.viewport(1280, 800);
  sent = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input), "http://localhost");
    const body = init?.body;
    sent.push({
      path: url.pathname,
      name: body instanceof FormData ? body.get("name") : null,
    });
    return answer();
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function VideoOnMain() {
  const { videoId = "" } = useParams();
  return (
    <>
      <h1>Video Editor {videoId}</h1>
      <NameYourBranch on={{ kind: "video", videoId }} />
    </>
  );
}

function CoursePage() {
  const { courseId = "" } = useParams();
  return (
    <>
      <h1>Course page</h1>
      <NameYourBranch on={{ kind: "course", courseId }} />
    </>
  );
}

const open = (path: string) => {
  const router = createMemoryRouter(
    [
      { path: "/videos/:videoId/edit", Component: VideoOnMain },
      { path: "/courses/:courseId", Component: CoursePage },
    ],
    { initialEntries: [path] }
  );
  render(<RouterProvider router={router} />);
  return router;
};

const nameBranch = async (name: string) => {
  await userEvent.click(page.getByRole("button", { name: "Name your Branch" }));
  await userEvent.fill(page.getByLabelText("Branch name"), name);
  await userEvent.click(page.getByRole("button", { name: "Create Branch" }));
};

describe("Name your Branch, on a Video on main", () => {
  it("creates the Branch and opens the same Video on it", async () => {
    answer = () =>
      Response.json({
        courseId: "course-1",
        branch: "rework",
        videoId: "video-on-rework",
      });
    const router = open("/videos/video-on-main/edit");

    await nameBranch("rework");

    await expect
      .element(
        page.getByRole("heading", { name: "Video Editor video-on-rework" })
      )
      .toBeVisible();
    expect(router.state.location.pathname).toBe("/videos/video-on-rework/edit");
    expect(sent).toEqual([
      { path: "/api/videos/video-on-main/name-branch", name: "rework" },
    ]);
  });

  it("goes to the course page on the Branch when the Branch has no such Video", async () => {
    answer = () =>
      Response.json({ courseId: "course-1", branch: "rework", videoId: null });
    const router = open("/videos/video-on-main/edit");

    await nameBranch("rework");

    await expect
      .element(page.getByRole("heading", { name: "Course page" }))
      .toBeVisible();
    expect(router.state.location.search).toBe("?branch=rework");
  });

  it("shows the refusal and stays put when the name is taken", async () => {
    answer = () =>
      Response.json(
        'Course course-1 already has an open Branch named "rework".',
        {
          status: 409,
        }
      );
    const router = open("/videos/video-on-main/edit");

    await nameBranch("rework");

    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent("already has an open Branch");
    expect(router.state.location.pathname).toBe("/videos/video-on-main/edit");
  });
});

describe("Name your Branch, on a Course page on main", () => {
  it("creates the Branch and opens the Course on it, ready to edit", async () => {
    answer = () =>
      Response.json({ courseId: "course-1", branch: "rework", videoId: null });
    const router = open("/courses/course-1");

    await nameBranch("rework");

    await expect
      .poll(() => router.state.location.search)
      .toBe("?branch=rework");
    expect(router.state.location.pathname).toBe("/courses/course-1");
    expect(sent).toEqual([
      { path: "/api/courses/course-1/name-branch", name: "rework" },
    ]);
  });
});
