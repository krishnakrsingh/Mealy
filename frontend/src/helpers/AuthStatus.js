import Cookie from "js-cookie";

export function isRestroUserAuthenticated() {
  const cookieVal = Cookie.get("restroprosaas__authenticated");
  return Boolean(
    cookieVal &&
    cookieVal !== "false" &&
    cookieVal !== "0" &&
    cookieVal !== "null" &&
    cookieVal !== "undefined"
  );
}
