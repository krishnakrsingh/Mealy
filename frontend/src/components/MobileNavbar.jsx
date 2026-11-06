import React, { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { IconChevronDown, IconMenu2, IconX } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { clsx } from "clsx";
import { iconStroke } from "../config/config";
import { useTheme } from "../contexts/ThemeContext";
import { getUserDetailsInLocalStorage } from "../helpers/UserDetails";
import { filterNavbarItems, getNavbarItems } from "./Navbar";

export default function MobileNavbar() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const { theme } = useTheme();
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState({});

  const user = getUserDetailsInLocalStorage();
  const navbarItems = filterNavbarItems(getNavbarItems(t), user);

  const primaryItems = navbarItems
    .filter((item) => item.type === "link")
    .slice(0, 3);

  const isRouteActive = (path) => pathname.startsWith(path);

  /**
   * A group is open when the user opened it, and by default when the screen
   * that is displayed belongs to the group.
   *
   * @param {object} group
   */
  const isGroupOpen = (group) => {
    if (openGroups[group.path] !== undefined) return openGroups[group.path];
    return (group.children || []).some((child) => isRouteActive(child.path));
  };

  const toggleGroup = (group) => {
    const next = !isGroupOpen(group);
    setOpenGroups((current) => ({ ...current, [group.path]: next }));
  };

  return (
    <>
      <nav className="fixed bottom-0 inset-x-0 z-40 md:hidden bg-white dark:bg-background border-t border-gray-200 dark:border-restro-border-green">
        <div className="flex items-center justify-between px-2 py-2.5">
          {primaryItems.map((item, index) => {
            const active = isRouteActive(item.path);
            return (
              <Link
                key={`${item.path}-${index}`}
                to={item.path}
                className={clsx(
                  "flex flex-col items-center justify-center flex-1 gap-0.5 py-1 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green motion-reduce:transition-none",
                  active ? "text-restro-green" : "text-gray-500 dark:text-gray-400"
                )}
              >
                {React.cloneElement(item.icon, {
                  stroke: iconStroke,
                  className: clsx("w-6 h-6", {
                    "text-restro-green": active,
                    "text-gray-500 dark:text-gray-400": !active,
                  }),
                })}
                <span className="text-[10px] font-medium truncate max-w-[4rem]">
                  {item.text}
                </span>
              </Link>
            );
          })}

          <button
            type="button"
            onClick={() => setIsMoreOpen(true)}
            aria-label="Open the menu"
            className={clsx(
              "flex flex-col items-center justify-center flex-1 gap-0.5 py-1 transition-colors",
              isMoreOpen ? "text-restro-green" : "text-gray-500 dark:text-gray-400"
            )}
          >
            <IconMenu2
              stroke={iconStroke}
              className={clsx("w-6 h-6", {
                "text-restro-green": isMoreOpen,
                "text-gray-500 dark:text-gray-400": !isMoreOpen,
              })}
            />
            <span className="text-[10px] font-medium">More</span>
          </button>
        </div>
      </nav>

      {isMoreOpen && (
        <button
          type="button"
          aria-label="Close the menu"
          onClick={() => setIsMoreOpen(false)}
          className="fixed inset-0 z-40 bg-black/30 md:hidden"
        />
      )}

      <div
        className={clsx(
          "fixed inset-x-0 bottom-0 z-50 md:hidden transform transition-transform duration-300 ease-out motion-reduce:transition-none",
          isMoreOpen ? "translate-y-0" : "translate-y-full"
        )}
      >
        <div className="mx-3 rounded-t-3xl bg-white dark:bg-[#1A1A1A] shadow-[0_24px_60px_rgba(15,23,42,0.25)] dark:shadow-none dark:border dark:border-restro-border-green dark:border-b-0 pb-6 pt-4">
          <div className="flex items-center justify-between px-4 pb-3">
            <h2 className="text-lg font-semibold text-restro-green-dark dark:text-foreground">
              Menu
            </h2>
            <button
              type="button"
              aria-label="Close menu"
              onClick={() => setIsMoreOpen(false)}
              className="p-1 rounded-full hover:bg-gray-100 dark:hover:bg-[#2A2A2A] transition-colors"
            >
              <IconX stroke={iconStroke} className="w-5 h-5 text-gray-400 dark:text-gray-500" />
            </button>
          </div>

          <div className="h-px bg-gray-100 dark:bg-restro-border-green mx-4 mb-3" />

          <div className="max-h-[60vh] overflow-y-auto px-2">
            {navbarItems
              .filter(
                (item) =>
                  item.type === "text" ||
                  (item.type === "link" &&
                    !primaryItems.some((pItem) => pItem.path === item.path))
              )
              .map((item, index) => {
                if (item.type === "text") {
                  return (
                    <div
                      key={`section-${item.text}-${index}`}
                      className="mt-4 mb-1 px-2 text-[10px] font-semibold tracking-[0.18em] uppercase text-gray-400"
                    >
                      {item.text}
                    </div>
                  );
                }

                if (item.type === "group") {
                  const isOpen = isGroupOpen(item);
                  const groupActive = item.children.some((child) => isRouteActive(child.path));

                  return (
                    <div key={`group-${item.path}-${index}`} className="mt-1">
                      <button
                        type="button"
                        onClick={() => toggleGroup(item)}
                        aria-expanded={isOpen}
                        className={clsx(
                          "flex w-full items-center gap-3 rounded-xl px-4 py-2.5 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green motion-reduce:transition-none",
                          groupActive
                            ? "bg-restro-green-light text-gray-900 dark:text-foreground"
                            : "text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-[#2A2A2A]"
                        )}
                      >
                        {React.cloneElement(item.icon, {
                          stroke: iconStroke,
                          className: "w-6 h-6 text-gray-500 dark:text-gray-400",
                        })}
                        <span className="flex-1 text-start">{item.text}</span>
                        <IconChevronDown
                          stroke={iconStroke}
                          size={16}
                          aria-hidden="true"
                          className={clsx("transition-transform", isOpen && "rotate-180")}
                        />
                      </button>

                      {isOpen ? (
                        <ul className="ml-8 border-l border-gray-200 dark:border-restro-border-green pl-2 mb-1">
                          {item.children.map((child) => (
                            <li key={child.path}>
                              <Link
                                to={child.path}
                                onClick={() => setIsMoreOpen(false)}
                                className={clsx(
                                  "block rounded-lg px-3 py-2 text-sm transition-colors",
                                  isRouteActive(child.path)
                                    ? "bg-restro-green-light font-semibold text-gray-900 dark:text-foreground"
                                    : "text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-[#2A2A2A]"
                                )}
                              >
                                {child.text}
                              </Link>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  );
                }

                const active = isRouteActive(item.path);
                return (
                  <Link
                    key={`item-${item.path}-${index}`}
                    to={item.path}
                    onClick={() => setIsMoreOpen(false)}
                    className={clsx(
                      "flex items-center gap-3 rounded-xl px-4 py-2.5 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green motion-reduce:transition-none",
                      active
                        ? "bg-restro-green-light text-gray-900 dark:text-foreground"
                        : "text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-[#2A2A2A]"
                    )}
                  >
                    {React.cloneElement(item.icon, {
                      stroke: iconStroke,
                      className: clsx("w-6 h-6", {
                        "text-gray-500 dark:text-gray-400": !active,
                        "text-gray-700 dark:text-foreground": active,
                      }),
                    })}
                    <span>{item.text}</span>
                  </Link>
                );
              })}
          </div>
        </div>
      </div>
    </>
  );
}
