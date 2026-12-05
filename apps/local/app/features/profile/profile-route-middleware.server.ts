import { data, type MiddlewareFunction } from "react-router";
import { readProfile, type Profile } from "@/packages/env/profile";
import { planningNotFoundMessage, routeAllowed } from "./profile-surfaces";

export const makeProfileRouteMiddleware =
  (profile: Profile): MiddlewareFunction<Response> =>
  async ({ request }, next) => {
    const { pathname } = new URL(request.url);
    if (!routeAllowed(profile, pathname)) {
      throw data(planningNotFoundMessage(pathname), { status: 404 });
    }
    return next();
  };

export const serverProfile: Profile = readProfile();

export const profileRouteMiddleware = makeProfileRouteMiddleware(serverProfile);
