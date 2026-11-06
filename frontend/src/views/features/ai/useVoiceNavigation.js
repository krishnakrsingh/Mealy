import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { matchVoiceIntent, isVoiceSupported } from "./voiceNavigation";

/**
 * Listen for a spoken navigation command.
 *
 * The Web Speech API transcribes the phrase, the local matcher decides what it
 * means and the hook navigates. NOTHING is sent to a server and no language
 * model is involved. An unknown phrase does nothing.
 *
 * @param {object} [options]
 * @param {number} [options.threshold] the confidence a phrase needs
 * @param {boolean} [options.enabled]
 * @returns {{supported:boolean, listening:boolean, transcript:string, intent:?object, start:Function, stop:Function, error:?string}}
 */
export default function useVoiceNavigation(options = {}) {
  const { threshold, enabled = true } = options;
  const navigate = useNavigate();
  const recognitionRef = useRef(null);
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [intent, setIntent] = useState(null);
  const [error, setError] = useState(null);

  const supported = isVoiceSupported();

  const stop = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch (stopError) {
        /* the recognition is already stopped */
      }
    }
    setListening(false);
  }, []);

  const start = useCallback(() => {
    if (!supported || !enabled) return;

    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const recognition = new Recognition();
    recognition.lang = "en-US";
    recognition.continuous = false;
    recognition.interimResults = false;

    recognition.onresult = (event) => {
      const phrase = event.results?.[0]?.[0]?.transcript || "";
      setTranscript(phrase);

      const match = matchVoiceIntent(phrase, { threshold });
      setIntent(match);
      if (match?.route) navigate(match.route);
    };

    recognition.onerror = (event) => {
      setError(event?.error || "voice_error");
      setListening(false);
    };

    recognition.onend = () => setListening(false);

    recognitionRef.current = recognition;
    setError(null);
    setListening(true);
    try {
      recognition.start();
    } catch (startError) {
      setError("voice_error");
      setListening(false);
    }
  }, [enabled, navigate, supported, threshold]);

  useEffect(() => () => stop(), [stop]);

  return { supported, listening, transcript, intent, start, stop, error };
}
