import toast, { Toaster } from "react-hot-toast";
import { useTheme } from "../contexts/ThemeContext";
export default function MyToaster() {
    const {theme} = useTheme();
  return (
    <Toaster
      toastOptions={{
        style: {
          background: theme === "dark" ? "#1a1a1a" : "#ffffff",
          color: theme === "dark" ? "#f5f5f5" : "#000000",
          zIndex: 99999,
        },
      }}
    />
  );
}
