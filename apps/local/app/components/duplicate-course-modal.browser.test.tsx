import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DuplicateCourseModal } from "./duplicate-course-modal";

let sent: string[] = [];

beforeEach(() => {
  sent = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    sent.push(String(input));
    return Response.json({ jobId: "job-1", courseId: "c2" });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

function renderModal(path: string, onOpenChange: (open: boolean) => void) {
  const router = createMemoryRouter(
    [
      {
        path: "/courses/:courseId",
        element: (
          <DuplicateCourseModal
            courseId="c1"
            currentName="Sample Course"
            open
            onOpenChange={onOpenChange}
          />
        ),
      },
    ],
    { initialEntries: [path] }
  );
  return render(<RouterProvider router={router} />);
}

describe("DuplicateCourseModal", () => {
  it("on a Branch, copies that Branch", async () => {
    const onOpenChange = vi.fn();
    const screen = renderModal("/courses/c1?branch=rework", onOpenChange);

    await expect
      .element(screen.getByText("Copies the rework Branch."))
      .toBeVisible();
    await screen.getByRole("button", { name: "Duplicate" }).click();

    await vi.waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(sent).toEqual(["/api/courses/c1/duplicate?branch=rework"]);
  });

  it("on main, copies main's head, or the draft Branch while main is empty", async () => {
    const onOpenChange = vi.fn();
    const screen = renderModal("/courses/c1", onOpenChange);

    await expect
      .element(
        screen.getByText(
          "Copies main's head. While main is empty, copies the draft Branch, or makes an empty Course if there is nothing to copy."
        )
      )
      .toBeVisible();
    await screen.getByRole("button", { name: "Duplicate" }).click();

    await vi.waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(sent).toEqual(["/api/courses/c1/duplicate"]);
  });
});
