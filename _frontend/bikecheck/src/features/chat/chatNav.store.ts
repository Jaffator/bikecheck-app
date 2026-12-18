// Which conversation the chat page is on, held outside the page so the desktop sidebar's
// conversation rows and the phone's More sheet can open one, and Historie open from them.
import { create } from "zustand";
import type { ConversationSelection } from "./conversations";

interface ChatNavStore {
  selection: ConversationSelection;
  setSelection: (selection: ConversationSelection) => void;
  historyOpened: boolean;
  setHistoryOpened: (opened: boolean) => void;
  // The conversation on screen, as the page resolved it; null is a new one.
  openId: number | null;
  setOpenId: (id: number | null) => void;
  // The conversation a live run is answering in; the server refuses to delete it meanwhile.
  runningId: number | null;
  setRunningId: (id: number | null) => void;
  // Leaving the chat forgets the pick, so coming back opens the latest conversation again.
  reset: () => void;
}

export const useChatNavStore = create<ChatNavStore>((set) => ({
  selection: null,
  setSelection: (selection) => set({ selection }),
  historyOpened: false,
  setHistoryOpened: (historyOpened) => set({ historyOpened }),
  openId: null,
  setOpenId: (openId) => set({ openId }),
  runningId: null,
  setRunningId: (runningId) => set({ runningId }),
  reset: () => set({ selection: null, historyOpened: false, openId: null }),
}));
