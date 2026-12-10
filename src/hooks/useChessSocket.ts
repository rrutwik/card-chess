import { useEffect, useRef, useState } from "react";
import { ChessSocket } from "../services/socket";
import { getGuestToken } from "../utils/sessionIdentity";
import { ChessGame } from "../services/api";

interface Props {
  gameId?: string;
  onGameUpdate: (game: ChessGame) => void;
  onJoinedGame?: (payload: { gameId: string; data?: ChessGame }) => void;
  /** Called when the server rejects an action, so the UI can re-sync with the real game state. */
  onError?: (err: { message: string; gameId?: string }) => void;
}

export function useChessSocket({ gameId, onGameUpdate, onJoinedGame, onError }: Props): {
  socket: ChessSocket | null;
  isConnected: boolean;
} {
  const [socketInstance, setSocketInstance] = useState<ChessSocket | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const callbackRef = useRef(onGameUpdate);
  const joinedRef = useRef(onJoinedGame);
  const errorRef = useRef(onError);

  // Always keep latest callback (prevents stale closure)
  useEffect(() => {
    callbackRef.current = onGameUpdate;
  }, [onGameUpdate]);

  useEffect(() => {
    joinedRef.current = onJoinedGame;
  }, [onJoinedGame]);

  useEffect(() => {
    errorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    if (!gameId) {
      setSocketInstance(null);
      return;
    }

    const token = localStorage.getItem("authToken");
    const guestToken = getGuestToken();

    if (!token && !guestToken) return;

    const socket = new ChessSocket(token ?? undefined, guestToken ?? undefined);
    setSocketInstance(socket);

    socket.joinGame(gameId);
    socket.onConnectionChange(setIsConnected);

    socket.onGameState((data) => {
      callbackRef.current(data);
    });

    socket.onJoinedGame((payload) => {
      joinedRef.current?.(payload);
    });

    socket.onError((err) => {
      errorRef.current?.(err);
    });

    return () => {
      socket.leaveGame(gameId);
      socket.offGameState();
      socket.offJoinedGame();
      socket.offError();
      socket.disconnect();
      setSocketInstance(null);
      setIsConnected(false);
    };
  }, [gameId]);

  return { socket: socketInstance, isConnected };
}