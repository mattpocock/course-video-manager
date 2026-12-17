import { userEvent } from "@vitest/browser/context";
import { createRoutesStub, redirect } from "react-router";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { LoginLinkForm } from "./login-link-form";
import { SignInForm, type SignInState } from "./sign-in-form";

const SECRET = "cvmlink_0123456789abcdef_secret";

const redeem = (link: string) =>
  link.endsWith(SECRET)
    ? redirect("/")
    : ({
        userCode: null,
        error: "That Login Link is no good: it was used already.",
      } satisfies SignInState);

const App = createRoutesStub([
  { path: "/", Component: () => <h1>Courses</h1> },
  {
    path: "/sign-in",
    Component: () => (
      <SignInForm page={{ notice: null, userCode: null, redirectTo: "/" }} />
    ),
    action: async ({ request }) =>
      redeem(String((await request.formData()).get("link") ?? "")),
  },
  {
    path: "/login-links/:secret",
    Component: LoginLinkForm,
    action: ({ params }) => redeem(params.secret ?? ""),
  },
]);

describe("signing in with a Login Link", () => {
  it("opened from the link, signs in and lands on the home page", async () => {
    const screen = render(<App initialEntries={[`/login-links/${SECRET}`]} />);
    await userEvent.click(
      screen.getByRole("button", { name: "Sign in on this device" })
    );
    await expect
      .element(screen.getByRole("heading", { name: "Courses" }))
      .toBeVisible();
  });

  it("pasted into the sign-in page, signs in and lands on the home page", async () => {
    const screen = render(<App initialEntries={["/sign-in"]} />);
    await userEvent.fill(
      screen.getByPlaceholder("Paste the Login Link"),
      `http://localhost:5173/login-links/${SECRET}`
    );
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await expect
      .element(screen.getByRole("heading", { name: "Courses" }))
      .toBeVisible();
  });

  it("a spent link stays on the page and says why", async () => {
    const screen = render(
      <App initialEntries={["/login-links/cvmlink_spent_link"]} />
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Sign in on this device" })
    );
    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent("used already");
  });
});
