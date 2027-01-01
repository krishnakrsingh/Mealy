import React, { useContext, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { IconChevronDown, IconChevronLeft, IconChevronRight } from "@tabler/icons-react";
import { clsx } from "clsx";
import Logo from "../assets/logo.svg";
import LogoDark from "../assets/LogoDark.svg";
import AvatarImg from "../assets/avatar.svg";
import { iconStroke } from "../config/config";
import { getUserDetailsInLocalStorage } from "../helpers/UserDetails";
import { NavbarContext } from "../contexts/NavbarContext";
import { toggleNavbar } from "../helpers/NavbarSettings";
import { useTranslation } from "react-i18next";
import { useTheme } from "../contexts/ThemeContext";
import { getNavbarItems, canSeeItem, filterNavbarItems } from "./navConfig";

export { getNavbarItems, canSeeItem, filterNavbarItems };
export default function Navbar() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const user = getUserDetailsInLocalStorage();
  const { theme } = useTheme();
  const [isNavbarCollapsed, setIsNavbarCollapsed] = useContext(NavbarContext);
  const [openGroups, setOpenGroups] = useState({});
  const [openFlyout, setOpenFlyout] = useState(null);

  const navbarItems = filterNavbarItems(getNavbarItems(t), user);

  /**
   * A group is open when the user opened it, and by default when the screen
   * that is displayed belongs to the group.
   *
   * @param {object} group
   */
  const isGroupOpen = (group) => {
    if (openGroups[group.path] !== undefined) return openGroups[group.path];
    return (group.children || []).some((child) => pathname.startsWith(child.path));
  };

  const toggleGroup = (group) => {
    const next = !isGroupOpen(group);
    setOpenGroups((current) => ({ ...current, [group.path]: next }));
  };

  const btnToggleNavbar = () => {
    const isNavCollapsed = toggleNavbar();
    if (isNavCollapsed) {
      setIsNavbarCollapsed(true);
    } else {
      setIsNavbarCollapsed(false);
    }
  };

  const isActive = (path) => pathname.includes(path);

  if (isNavbarCollapsed) {
    return (
      <div className="flex flex-col items-start gap-4 h-screen px-5 py-6 overflow-y-auto fixed left-0 top-0 bg-mealy-green-light">

        <img src={theme === "dark" ? LogoDark : Logo} alt="logo" className="w-12 block mb-6" />
        {navbarItems.filter(item => {
          if (item.type === "text") return false;
          return true;
        }).map((item, index) => {
          if (item.type === "text") {
            return null;
          }

          if (item.type === "group") {
            const isOpen = openFlyout === item.path;
            return (
              <div key={`${item.path}-${index}`} className="relative">
                <button
                  type="button"
                  onClick={() => setOpenFlyout(isOpen ? null : item.path)}
                  aria-expanded={isOpen}
                  aria-label={item.text}
                  className={clsx(
                    `w-12 h-12 flex items-center justify-center rounded-full transition focus:outline-none focus-visible:ring-2 focus-visible:ring-mealy-green motion-reduce:transition-none`,
                    {
                      "bg-mealy-bg-hover-dark-mode font-medium text-white": theme === 'dark' && isActive(item.path),
                      "bg-mealy-border-green-light font-medium text-black": theme !== 'black' && isActive(item.path),
                      "hover:bg-mealy-bg-hover-dark-mode": theme === 'dark' && !isActive(item.path),
                      "hover:bg-mealy-border-green-light": theme !== 'black' && !isActive(item.path),
                    }
                  )}
                >
                  {React.cloneElement(item.icon, {
                    className: clsx(
                      "transition-colors text-current",
                      {
                        'text-white': theme === 'dark' && isActive(item.path),
                        'text-black': theme !== 'black' && isActive(item.path),
                      }
                    ),
                  })}
                </button>

                {isOpen ? (
                  <div className="absolute left-14 top-0 z-50 w-56 rounded-2xl border border-mealy-border-green bg-background p-2 shadow-xl">
                    <p className="px-3 py-2 text-xs font-bold uppercase tracking-wider text-mealy-text">
                      {item.text}
                    </p>
                    {item.children.map((child) => (
                      <Link
                        key={child.path}
                        to={child.path}
                        onClick={() => setOpenFlyout(null)}
                        className={clsx(
                          "block rounded-xl px-3 py-2 text-sm transition hover:bg-mealy-bg-gray",
                          isActive(child.path) ? "font-semibold text-mealy-green" : "text-mealy-text"
                        )}
                      >
                        {child.text}
                      </Link>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          }

          return (
            <Link
              key={index}
              className={clsx(
                `w-12 h-12 flex items-center justify-center rounded-full transition focus:outline-none focus-visible:ring-2 focus-visible:ring-mealy-green motion-reduce:transition-none`,
                {
                  "bg-mealy-bg-hover-dark-mode font-medium text-white": theme === 'dark' && pathname.includes(item.path),
                  "bg-mealy-border-green-light font-medium text-black": theme !== 'black' && pathname.includes(item.path),
                  "hover:bg-mealy-bg-hover-dark-mode": theme === 'dark' && !pathname.includes(item.path),
                  "hover:bg-mealy-border-green-light": theme !== 'black' && !pathname.includes(item.path),
                }
              )}
              to={item.path}
              aria-label={item.text}
            >
              {React.cloneElement(item.icon, {
                className: clsx(
                  "transition-colors text-current",
                  {
                    'text-white': theme === 'dark' && pathname.includes(item.path),
                    'text-black': theme !== 'black' && pathname.includes(item.path),
                  }
                ),
              })}
            </Link>
          );
        })}

        <button
          onClick={btnToggleNavbar}
          aria-label="Expand the navigation"
          className="w-12 h-12 flex items-center justify-center rounded-full transitionborder border-mealy-green-light hover:bg-mealy-border-green text-mealy-text focus:outline-none focus-visible:ring-2 focus-visible:ring-mealy-green"
        >
          <IconChevronRight stroke={iconStroke} />
        </button>
      </div>
    );
  }

  return (
    <div className="relative h-screen">
      <div className="flex flex-col items-start gap-2 md:w-72  md:gap-3 h-screen px-5 py-6 overflow-y-auto fixed left-0 top-0 bg-mealy-green-light">
        <img src={theme === 'dark' ? LogoDark : Logo} alt="logo" className="block w-12 md:w-auto md:h-14 mb-2 md:mb-6" />

        <div className="hidden md:flex items-center gap-2 w-full md:mb-6">
          <img
            src={AvatarImg}
            alt="avatar"
            className="md:w-12 md:h-12 rounded-full block"
          />
          <div>
            <p className="font-medium">{user.name}</p>
            <p className="text-xs text-gray-500">
              {new String(user.role).toUpperCase()}
              {user.designation && <span>, {user.designation}</span>}
            </p>
          </div>
        </div>

        {
          navbarItems.map((item, index) => {
            if (item.type == "text") {
              return (
                <p key={`section-${item.text}-${index}`} className="font-bold hidden md:block">
                  {item.text}
                </p>
              );
            }

            if (item.type == "group") {
              const isOpen = isGroupOpen(item);
              const groupActive = isActive(item.path);

              return (
                <div key={`group-${item.path}-${index}`} className="w-full">
                  <button
                    type="button"
                    onClick={() => toggleGroup(item)}
                    aria-expanded={isOpen}
                    aria-controls={`nav-group-${index}`}
                    className={clsx(
                      `w-12 h-12 md:w-full flex justify-center md:justify-normal items-center md:gap-1 md:px-4 md:py-3 rounded-full transition group focus:outline-none focus-visible:ring-2 focus-visible:ring-mealy-green motion-reduce:transition-none`,
                      {
                        'bg-mealy-border-green-light font-medium': theme !== 'black' && groupActive,
                        'bg-mealy-bg-hover-dark-mode font-medium text-white': theme === 'dark' && groupActive,
                        'hover:bg-mealy-bg-hover-dark-mode hover:text-white': theme === 'dark' && !groupActive,
                        'hover:bg-mealy-border-green-light': theme !== 'black' && !groupActive,
                        'text-white': theme === 'dark' && !groupActive,
                        'text-black': theme === 'dark' && groupActive,
                        'text-mealy-text-light-mode hover:text-black': theme !== 'black',
                      }
                    )}
                  >
                    {React.cloneElement(item.icon, {
                      className: clsx(
                        'transition-colors',
                        {
                          'text-white group-hover:text-white hover:text-white': theme === 'dark',
                          'text-black': theme !== 'black',
                        }
                      ),
                    })}
                    <p
                      className={clsx(
                        'hidden md:block transition-colors',
                        {
                          'text-white group-hover:text-white hover:text-white': theme === 'dark',
                          'text-gray-900 group-hover:text-black': theme !== 'black',
                          'text-black': theme !== 'black' && groupActive,
                        }
                      )}
                    >
                      {item.text}
                    </p>
                    <IconChevronDown
                      stroke={iconStroke}
                      size={16}
                      aria-hidden="true"
                      className={clsx(
                        "hidden md:block ml-auto transition-transform",
                        isOpen && "rotate-180"
                      )}
                    />
                  </button>

                  <ul
                    id={`nav-group-${index}`}
                    hidden={!isOpen}
                    className="hidden md:block mt-1 ml-4 border-l border-mealy-border-green pl-2"
                  >
                    {item.children.map((child) => (
                      <li key={child.path}>
                        <Link
                          to={child.path}
                          className={clsx(
                            "block rounded-lg px-3 py-2 text-sm transition focus:outline-none focus-visible:ring-2 focus-visible:ring-mealy-green",
                            isActive(child.path)
                              ? theme === 'dark'
                                ? "bg-mealy-bg-hover-dark-mode font-semibold text-white"
                                : "bg-mealy-border-green-light font-semibold text-mealy-green-dark"
                              : theme === 'dark'
                                ? "text-mealy-text hover:bg-mealy-bg-hover-dark-mode hover:text-white"
                                : "text-mealy-text hover:bg-mealy-border-green-light hover:text-mealy-green-dark"
                          )}
                        >
                          {child.text}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            }

            return (

              <Link
                key={index}
                to={item.path}
                className={clsx(
                  `w-12 h-12 md:w-full flex justify-center md:justify-normal items-center md:gap-1 md:px-4 md:py-3 rounded-full transition group focus:outline-none focus-visible:ring-2 focus-visible:ring-mealy-green motion-reduce:transition-none`,
                  {
                    'bg-mealy-border-green-light font-medium': theme !== 'black' && pathname.includes(item.path),
                    'bg-mealy-bg-hover-dark-mode font-medium text-white': theme === 'dark' && pathname.includes(item.path),
                    'hover:bg-mealy-bg-hover-dark-mode hover:text-white': theme === 'dark' && !pathname.includes(item.path),
                    'hover:bg-mealy-border-green-light': theme !== 'black' && !pathname.includes(item.path),
                    'text-white': theme === 'dark' && !pathname.includes(item.path),
                    'text-black': theme === 'dark' && pathname.includes(item.path),
                    'text-mealy-text-light-mode hover:text-black': theme !== 'black',
                  }
                )}
              >
                {React.cloneElement(item.icon, {
                  className: clsx(
                    'transition-colors',
                    {
                      'text-white group-hover:text-white hover:text-white': theme === 'dark',
                      'text-black': theme !== 'black',
                    }
                  ),
                })}
                <p
                  className={clsx(
                    'hidden md:block transition-colors',
                    {
                      'text-white group-hover:text-white hover:text-white': theme === 'dark',
                      'text-gray-900 group-hover:text-black': theme !== 'black',
                      'text-black': theme !== 'black' && pathname.includes(item.path),
                    }
                  )}
                >
                  {item.text}
                </p>
              </Link>

            );
          })
        }
      </div>

      <button
        onClick={btnToggleNavbar}
        aria-label="Collapse the navigation"
        className="w-9 h-9 hidden md:flex items-center justify-center rounded-full border transition bg-mealy-green-light border-mealy-border-green dark:bg-mealy-gray hover:bg-gray-100 dark:hover:bg-mealy-button-hover text-gray-500 fixed bottom-4 left-[17.5rem] -translate-x-1/2 focus:outline-none focus-visible:ring-2 focus-visible:ring-mealy-green"
      >
        <IconChevronLeft stroke={iconStroke} size={18} />
      </button>
    </div>
  );
}
