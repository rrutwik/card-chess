import { useCallback, useEffect, useRef, useState } from "react";
import { Chess, Move, Square } from "chess.js";
import { MoveHistory, PlayingCard } from "../types/game";
import { CardChessMap } from "../constants/chess";
import { ChessAPI, ChessGame } from "../services/api";
import { useChessSocket } from "./useChessSocket";
import { CardChessMove, getBestMove } from "../utils/bot";
import { playSound } from "../utils/sounds";
import { ChessSocket } from "../services/socket";

export const MAX_CHECK_ATTEMPTS = 5;

const DEFAULT_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

// The server hides the draw pile and only reports how many cards are left.
const remainingCards = (g?: ChessGame | null): number =>
  g?.game_state?.cards_remaining ?? (g?.game_state?.cards_deck || []).length;

export interface GameState {
  deck: PlayingCard[];
  currentCards: PlayingCard[]; // Array of multiple cards
  cardsToDrawCount: number; // How many cards to draw (1-5)
  currentPlayer: "white" | "black";
  userColor: "white" | "black";
  isPlayerInGame: boolean;
  checkAttempts: number;
  gameOver: boolean;
  winner: "white" | "black" | "draw" | null;
  fromMoveSelected: Square | null;
  validMoves: Move[];
  moveHistory: MoveHistory[];
  noValidCard: boolean;
  isInCheck: boolean;
  canDrawCard: boolean;
  cardsRemaining: number;
  gameStatus?: "active" | "completed" | "abandoned" | "waiting_for_opponent";
  version: number;
  pendingPromotion: {
    fromSquare: Square;
    toSquare: Square;
    card: PlayingCard;
  } | null;
}

interface UseCardChessOptions {
  userId?: string;
  onGameUpdate?: (
    fen: string,
    currentPlayer: string,
    currentCard: PlayingCard | null
  ) => void;
  onGameStateChanged: (game: ChessGame) => void;
}

function checkMove(move: Move, card: PlayingCard) {
  if (!card) return false;
  if (card.suit === "joker") return true;

  const cardValue = String(card.value);

  const pawnCards = ["2", "3", "4", "5", "6", "7", "8", "9"];
  if (pawnCards.includes(cardValue)) {
    if (move.piece !== "p") return false;

    const fromSquare = move.from;
    if (!fromSquare) return false;
    const file = fromSquare[0] as keyof typeof CardChessMap;
    if (CardChessMap && CardChessMap[file]) {
      return CardChessMap[file] === cardValue;
    }
    return true;
  }

  const mapping: Record<string, string> = {
    A: "r",
    "10": "n",
    J: "b",
    Q: "q",
    K: "k",
  };

  if (mapping[cardValue]) {
    return move.piece === mapping[cardValue];
  }

  return false;
}

function getValidMovesFromSquareForCard(
  game: Chess,
  fromSquare: Square,
  card: PlayingCard,
  currentPlayer: "white" | "black"
) {
  const moves: Move[] = [];
  const possibleMoves = game.moves({
    square: fromSquare,
    verbose: true,
  });

  for (const move of possibleMoves) {
    if (checkMove(move, card)) {
      moves.push(move);
    }
  }

  return moves;
}

function getValidMovesForMultipleCards(game: Chess, cards: PlayingCard[]): CardChessMove[] {
  if (!cards || cards.length === 0) return [];
  const allMoves = game.moves({ verbose: true }) as Move[];
  const validMovesMap = new Map<string, CardChessMove>();
  for (const card of cards) {
    const movesForCard = allMoves.filter((move) => {
      if (!move) return false;
      const sideToMove = game.turn();
      if (move.color !== sideToMove) return false;
      return checkMove(move, card);
    });
    movesForCard.forEach((move) => {
      const botMove = { ...move, card } as CardChessMove;
      validMovesMap.set(`${move.from}${move.to}`, botMove);
    });
  }
  return Array.from(validMovesMap.values());
}

export function useCardChess(
  game: ChessGame | null,
  options: UseCardChessOptions
) {
  const { userId } = options;
  const gameId = game?.game_id;

  const gameRef = useRef(new Chess(game?.game_state?.fen || undefined));
  const chessSocketRef = useRef<ChessSocket | null>(null);
  // Ref to track version without depending on full gameState in callbacks
  const versionRef = useRef(game?.version || 0);
  const gameStatusRef = useRef(game?.game_state?.status || "active");
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const [drawPending, setDrawPending] = useState(false);
  const drawTimeoutRef = useRef<number | null>(null);
  const resyncGameRef = useRef<(forceThrottle?: boolean) => Promise<void>>(async () => {});
  const [gameState, setGameState] = useState<GameState>(() => ({
    deck: game?.game_state?.cards_deck || [],
    currentCards: game?.game_state?.current_cards || [],
    cardsToDrawCount: game?.cards_to_draw || 1,
    currentPlayer: "white",
    userColor: "white",
    isPlayerInGame: game
      ? game.player_white === userId || game.player_black === userId
      : false,
    checkAttempts: 0,
    gameOver: false,
    winner: null,
    fromMoveSelected: null,
    validMoves: [],
    moveHistory: [],
    noValidCard: false,
    isInCheck: false,
    canDrawCard: game?.game_state?.status === "active",
    gameStatus: game?.game_state?.status || "active",
    cardsRemaining: remainingCards(game),
    version: game?.version || 0,
    pendingPromotion: null,
  }));

  useEffect(() => {
    if (game) {
      const newGameVersion = game.version;

      gameRef.current.load(game.game_state.fen);
      const isPlayerInGame =
        game.player_white === userId || game.player_black === userId;
      const isInCheck = gameRef.current.inCheck();
      let moves: Move[] = [];
      if (game.game_state.current_cards && game.game_state.current_cards.length > 0) {
        // Get valid moves for ANY of the current cards
        moves = getValidMovesForMultipleCards(
          gameRef.current,
          game.game_state.current_cards
        );
      }
      setGameState((prev) => ({
        ...prev,
        currentPlayer: game.game_state.turn,
        deck: game.game_state.cards_deck || [],
        moveHistory: game.game_state.moves || [],
        gameOver: game.game_state.status === "completed" || game.game_state.status === "abandoned",
        winner: game.game_state.winner || null,
        checkAttempts: game.game_state.check_attempts || 0,
        fromMoveSelected: null,
        isInCheck: isInCheck,
        gameStatus: game.game_state.status,
        version: newGameVersion,
        userColor: game.player_white === userId ? "white" : "black",
        isPlayerInGame,
        currentCards: game.game_state.current_cards || [],
        cardsToDrawCount: game.cards_to_draw || 1,
        cardsRemaining: remainingCards(game),
        validMoves: moves,
        noValidCard: (game.game_state.current_cards || []).length > 0 && moves.length === 0,
        pendingPromotion: null,
      }));
      gameStatusRef.current = game.game_state.status;
      versionRef.current = newGameVersion;
    }
  }, [game, userId]);

  // Sync game state with backend
  const syncWithBackend = useCallback(
    (
      fen: string,
      turn: "white" | "black",
      current_cards: PlayingCard[] | null,
      check_attempts: number,
      moves: MoveHistory[],
      currentVersion: number,
      status: "active" | "completed" | "abandoned",
      winner: "white" | "black" | "draw" | undefined = undefined
    ) => {
      if (!gameId || !userId || !chessSocketRef.current) return;

      try {
        chessSocketRef.current.updateGameState(
          gameId,
          currentVersion,
          {
            fen,
            turn,
            current_cards,
            check_attempts,
            moves,
            status,
            winner,
          }
        );
      } catch (error) {
        console.error("Failed to sync with backend:", error);
      }
    },
    [gameId, userId]
  );

  const clearDrawPending = useCallback(() => {
    if (drawTimeoutRef.current !== null) {
      window.clearTimeout(drawTimeoutRef.current);
      drawTimeoutRef.current = null;
    }
    setDrawPending(false);
  }, []);

  useEffect(() => {
    return () => {
      if (drawTimeoutRef.current !== null) {
        window.clearTimeout(drawTimeoutRef.current);
        drawTimeoutRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (
      gameState.currentCards && gameState.currentCards.length > 0
    ) {
      const moves = getValidMovesForMultipleCards(
        gameRef.current,
        gameState.currentCards
      );
      // console.log("Valid moves:", moves);
      setGameState((prev) => ({
        ...prev,
        validMoves: moves,
        noValidCard: moves.length === 0,
      }));
    } else {
      setGameState((prev) => (prev.noValidCard ? { ...prev, noValidCard: false } : prev));
    }
  }, [gameState.currentCards, gameState.userColor, gameState.currentPlayer]);

  const drawCard = useCallback(() => {
    if (gameState.gameOver || drawPending) return;
    if (!gameId || !chessSocketRef.current?.isConnected()) return;
    // Emit to backend — backend pops cards from its deck, saves, then broadcasts game_updated to the room.
    // Use an ack + 5s timeout fallback so a dropped/offline emit never leaves canDrawCard stuck false.
    playSound('cardDraw');
    setDrawPending(true);
    setGameState((prev) => ({ ...prev, canDrawCard: false, noValidCard: false }));

    if (drawTimeoutRef.current !== null) {
      window.clearTimeout(drawTimeoutRef.current);
    }
    drawTimeoutRef.current = window.setTimeout(() => {
      drawTimeoutRef.current = null;
      setDrawPending(false);
      void resyncGameRef.current(false);
    }, 5000);

    chessSocketRef.current.drawCard(gameId, (res) => {
      if (!res?.ok) {
        clearDrawPending();
        void resyncGameRef.current(false);
      }
    });
  }, [
    gameState.gameOver,
    drawPending,
    gameId,
    clearDrawPending,
  ]);

  const updateMove = useCallback(
    (usedCard: PlayingCard, move: Move) => {
      if (gameState.gameOver) return;

      const newMoveHistory = [
        ...gameState.moveHistory,
        {
          move: {
            from: move.from,
            to: move.to,
            piece: move.piece,
          },
          cards: gameState.currentCards,
          usedCard: usedCard,
          player: gameState.currentPlayer,
        },
      ];

      const nextPlayer = gameRef.current.turn() === "w" ? "white" : "black";
      const opponentInCheck = gameRef.current.inCheck();
      let gameOver = false;
      let winner: "white" | "black" | "draw" | null = null;

      if (gameRef.current.isCheckmate()) {
        gameOver = true;
        winner = gameState.currentPlayer;
        playSound('checkmate');
      } else if (
        gameRef.current.isStalemate() ||
        gameRef.current.isDraw() ||
        gameRef.current.isThreefoldRepetition()
      ) {
        gameOver = true;
        winner = "draw";
        playSound('draw');
      } else if (opponentInCheck) {
        playSound('check');
      } else if (move.captured) {
        playSound('capture');
      } else {
        playSound('move');
      }

      // Single batched state update
      setGameState((prev) => ({
        ...prev,
        checkAttempts: 0,
        fromMoveSelected: null,
        validMoves: [],
        currentCards: [],
        moveHistory: newMoveHistory,
        isInCheck: opponentInCheck,
        currentPlayer: nextPlayer,
        gameOver,
        winner,
        pendingPromotion: null,
      }));

      syncWithBackend(
        gameRef.current.fen(),
        nextPlayer,
        null,
        0,
        newMoveHistory,
        versionRef.current,
        gameOver ? "completed" : "active",
        winner || undefined
      );
    },
    [
      gameState.currentPlayer,
      gameState.gameOver,
      gameState.moveHistory,
      syncWithBackend,
    ]
  );

  const chessMakeMove = useCallback(
    (fromSquare: Square, toSquare: Square, promotion: string, usedCard: PlayingCard) => {
      // A move made offline would show on the board but might never reach the server.
      if (!chessSocketRef.current?.isConnected()) return false;

      try {
        const mv = gameRef.current.move({
          from: fromSquare,
          to: toSquare,
          promotion,
        });

        if (!gameState.currentCards || gameState.currentCards.length === 0) {
          console.error("No current cards selected");
          return false;
        }

        updateMove(usedCard, mv);
        return true;
      } catch (e) {
        console.error("Invalid move attempt:", e);
        return false;
      }
    },
    [gameState.currentCards, updateMove, gameState.isInCheck]
  );

  const handleSquareClick = useCallback(
    (square: Square, piece: any | null) => {
      if (gameState.gameOver || !gameState.currentCards || gameState.currentCards.length === 0) return;

      if (gameState.fromMoveSelected) {
        // Find which card allows this move
        let validCard: PlayingCard | null = null;
        let selectedMoves: Move[] = [];

        for (const card of gameState.currentCards) {
          const validMovesForSelection = getValidMovesFromSquareForCard(
            gameRef.current,
            gameState.fromMoveSelected,
            card,
            gameState.currentPlayer
          );

          const found = validMovesForSelection.some(
            (m) => m.from === gameState.fromMoveSelected && m.to === square
          );
          if (found) {
            validCard = card;
            selectedMoves = validMovesForSelection;
            break;
          }
        }

        if (validCard) {
          const isPromotion = selectedMoves.some(
            (m) => m.from === gameState.fromMoveSelected && m.to === square && m.promotion
          );
          if (isPromotion) {
            setGameState((prev) => ({
              ...prev,
              pendingPromotion: {
                fromSquare: gameState.fromMoveSelected as Square,
                toSquare: square as Square,
                card: validCard as PlayingCard,
              },
            }));
            return;
          }
          chessMakeMove(gameState.fromMoveSelected, square, "q", validCard);
          return;
        } else {
          const moves = getValidMovesForMultipleCards(
            gameRef.current,
            gameState.currentCards
          );
          setGameState((prev) => ({
            ...prev,
            fromMoveSelected: null,
            validMoves: moves,
          }));
          return;
        }
      }

      const clickedPiece = gameRef.current.get(square);
      const clickedColor = clickedPiece
        ? clickedPiece.color === "w"
          ? "white"
          : "black"
        : null;
      if (clickedPiece && clickedColor === gameState.currentPlayer) {
        setGameState((prev) => ({ ...prev, fromMoveSelected: square }));
        const moves = getValidMovesForMultipleCards(
          gameRef.current,
          gameState.currentCards
        );
        setGameState((prev) => ({
          ...prev,
          fromMoveSelected: square,
          validMoves: moves,
        }));
      } else {
        setGameState((prev) => ({
          ...prev,
          fromMoveSelected: null,
          validMoves: [],
        }));
      }
    },
    [
      gameState.fromMoveSelected,
      gameState.currentCards,
      gameState.currentPlayer,
      gameState.gameOver,
      chessMakeMove,
    ]
  );

  const onDrop = useCallback(
    (fromSquare: Square, toSquare: Square) => {
      if (!gameState.currentCards || gameState.currentCards.length === 0 || gameState.gameOver) return false;

      try {
        // Find which card allows this move
        for (const card of gameState.currentCards) {
          const validMovesForSelection = getValidMovesFromSquareForCard(
            gameRef.current,
            fromSquare,
            card,
            gameState.currentPlayer
          );

          const found = validMovesForSelection.some(
            (m) => m.from === fromSquare && m.to === toSquare
          );

          if (found) {
            const isPromotion = validMovesForSelection.some(
              (m) => m.from === fromSquare && m.to === toSquare && m.promotion
            );
            if (isPromotion) {
              setGameState((prev) => ({
                ...prev,
                pendingPromotion: {
                  fromSquare,
                  toSquare,
                  card,
                },
              }));
              return true;
            }
            return chessMakeMove(fromSquare, toSquare, "q", card);
          }
        }

        return false;
      } catch (err) {
        console.error("Invalid drop move:", err);
        return false;
      }
    },
    [
      gameState.currentCards,
      gameState.gameOver,
      chessMakeMove,
      gameState.currentPlayer,
    ]
  );

  const playSmartValidMove = useCallback(async (possibleMoves: CardChessMove[]) => {
    if (
      !gameState.currentCards ||
      gameState.currentCards.length === 0 ||
      gameState.gameOver
    ) return false;

    if (!possibleMoves.length) return false;

    const bestMove = getBestMove(gameRef.current, possibleMoves);

    if (bestMove) {
      return chessMakeMove(bestMove.from, bestMove.to, bestMove.promotion || "q", bestMove.card);
    }
    return false;
  }, [
    gameState.currentCards,
    gameState.gameOver,
    gameState.currentPlayer,
    chessMakeMove,
  ]);

  const playRandomValidMove = useCallback(async () => {
    if (!gameState.currentCards || gameState.currentCards.length === 0 || gameState.gameOver) return false;

    const possibleMoves = getValidMovesForMultipleCards(
      gameRef.current,
      gameState.currentCards
    );

    if (possibleMoves.length === 0) return false;

    const isMoved = await playSmartValidMove(possibleMoves);
    if (isMoved) return true;
    const randomMove = possibleMoves[Math.floor(Math.random() * possibleMoves.length)];

    if (!randomMove.card) return false;
    return chessMakeMove(randomMove.from as Square, randomMove.to as Square, randomMove.promotion || "q", randomMove.card);
  }, [gameState.currentCards, gameState.gameOver, chessMakeMove, gameState.currentPlayer, playSmartValidMove]);

  const resolvePromotion = useCallback((piece: string) => {
    if (!gameState.pendingPromotion) return;
    const { fromSquare, toSquare, card } = gameState.pendingPromotion;
    chessMakeMove(fromSquare, toSquare, piece, card);
    setGameState((prev) => ({ ...prev, pendingPromotion: null, validMoves: [], fromMoveSelected: null }));
  }, [gameState.pendingPromotion, chessMakeMove]);

  const cancelPromotion = useCallback(() => {
    setGameState((prev) => ({ ...prev, pendingPromotion: null, fromMoveSelected: null }));
  }, []);

  const applyServerGame = useCallback((updatedGame: ChessGame, force = false) => {
    clearDrawPending();
    const statusChanged = gameStatusRef.current !== updatedGame.game_state.status;
    if (!force && updatedGame.version <= versionRef.current && !statusChanged) return;
    // console.log("Socket Update", updatedGame.version, versionRef.current);
    versionRef.current = updatedGame.version;
    gameStatusRef.current = updatedGame.game_state.status;

    const backendCards = updatedGame.game_state.current_cards || [];

    gameRef.current.load(updatedGame.game_state.fen);

    let moves: Move[] = [];
    if (backendCards.length > 0) {
      moves = getValidMovesForMultipleCards(
        gameRef.current,
        backendCards
      );
    }

    setGameState((prev) => ({
      ...prev,
      version: updatedGame.version,
      isInCheck: gameRef.current.inCheck(),
      currentPlayer: updatedGame.game_state.turn,
      moveHistory: updatedGame.game_state.moves || [],
      currentCards: backendCards,
      fromMoveSelected: null,
      validMoves: moves,
      noValidCard: backendCards.length > 0 && moves.length === 0,
      deck: updatedGame.game_state.cards_deck || [],
      cardsRemaining: remainingCards(updatedGame),
      checkAttempts: updatedGame.game_state.check_attempts || 0,
      gameStatus: updatedGame.game_state.status,
      gameOver: updatedGame.game_state.status === "completed" || updatedGame.game_state.status === "abandoned",
      winner: updatedGame.game_state.winner || null,
      pendingPromotion: null,
    }));

    optionsRef.current.onGameStateChanged?.(updatedGame);
  }, [clearDrawPending]);

  const lastResyncRef = useRef(0);
  const resyncGame = useCallback(async (forceThrottle = false) => {
    if (!gameId) return;
    const now = Date.now();
    if (!forceThrottle && now - lastResyncRef.current < 1000) return; // avoid error -> resync -> error loops
    lastResyncRef.current = now;
    try {
      const response = await ChessAPI.getGameQuiet(gameId);
      applyServerGame(response.data.data, true);
    } catch (e) {
      console.error("Failed to re-sync game state:", e);
    }
  }, [gameId, applyServerGame]);
  resyncGameRef.current = resyncGame;

  const handleSocketUpdate = useCallback(
    (updatedGame: ChessGame) => applyServerGame(updatedGame, false),
    [applyServerGame]
  );

  const handleJoinedGame = useCallback(
    (payload: { gameId: string; data?: ChessGame }) => {
      if (payload?.data) {
        // Same version still overwrites: it undoes a move that was lost with the old connection.
        applyServerGame(payload.data, payload.data.version >= versionRef.current);
      } else {
        void resyncGame(true);
      }
    },
    [applyServerGame, resyncGame]
  );

  // The server rejected something we did (stale version, illegal move, not our turn...). Moves are
  // applied to the local board optimistically, so without this the screen would keep showing a move
  // the server never accepted. Re-fetch the real game and overwrite local state.
  const handleSocketError = useCallback(async (err: { message: string }) => {
    console.warn("Server rejected an action:", err?.message);
    clearDrawPending();
    await resyncGame(false);
  }, [clearDrawPending, resyncGame]);


  const { socket: chessSocket, isConnected } = useChessSocket({
    gameId,
    onGameUpdate: handleSocketUpdate,
    onJoinedGame: handleJoinedGame,
    onError: handleSocketError,
  });

  useEffect(() => {
    chessSocketRef.current = chessSocket;
  }, [chessSocket]);
  // useEffect(() => {
  //   if (!gameId || !userId) return;

  //   const pollForUpdates = async () => {
  //     try {
  //       const response = await ChessAPI.getGame(gameId);
  //       const latestGame = response.data.data;

  //       // Only update if version changed OR status changed
  //       const versionChanged = latestGame.version > versionRef.current;
  //       const statusChanged = gameState.gameStatus !== latestGame.game_state.status;

  //       if (versionChanged || statusChanged) {
  //         versionRef.current = latestGame.version;
  //         const backendCards = latestGame.game_state.current_cards || [];

  //         gameRef.current.load(latestGame.game_state.fen);
  //         let moves = [] as Move[];
  //         if (backendCards.length > 0) {
  //           moves = getValidMovesForMultipleCards(
  //             gameRef.current,
  //             backendCards
  //           );
  //         }

  //         // Update game state
  //         setGameState((prev) => ({
  //           ...prev,
  //           version: latestGame.version,
  //           isInCheck: gameRef.current.inCheck(),
  //           currentPlayer: latestGame.game_state.turn,
  //           moveHistory: latestGame.game_state.moves || [],
  //           currentCards: backendCards,
  //           fromMoveSelected: null,
  //           validMoves: moves,
  //           deck: latestGame.game_state.cards_deck || [],
  //           cardsRemaining: (latestGame.game_state.cards_deck || []).length,
  //           checkAttempts: latestGame.game_state.check_attempts || 0,
  //           gameStatus: latestGame.game_state.status,
  //           gameOver: latestGame.game_state.status === "completed",
  //         }));

  //         // Notify parent component if status changed (e.g., opponent joined)
  //         if (statusChanged) {
  //           options.onGameStateChanged(latestGame);
  //         }
  //       }
  //     } catch (error) {
  //       console.error("Error polling for game updates:", error);
  //     }
  //   };

  //   let intervalId = null as unknown as NodeJS.Timeout;
  //   if (gameState.gameStatus === "waiting_for_opponent" || gameState.gameStatus === "active") {
  //     intervalId = setInterval(pollForUpdates, 2000);
  //   }
  //   return () => {
  //     if (intervalId) {
  //       clearInterval(intervalId);
  //     }
  //   };
  // }, [gameId, userId, gameState.gameStatus, options]);

  useEffect(() => {
    const canDraw =
      isConnected &&
      !drawPending &&
      gameState.isPlayerInGame &&
      gameState.userColor === gameState.currentPlayer &&
      (gameState.currentCards.length === 0 || gameState.noValidCard) &&
      !gameState.gameOver &&
      gameState.gameStatus === "active";
    setGameState((prev) => ({ ...prev, canDrawCard: canDraw }));
  }, [
    isConnected,
    drawPending,
    gameState.currentPlayer,
    gameState.userColor,
    gameState.isPlayerInGame,
    gameState.currentCards,
    gameState.noValidCard,
    gameState.gameOver,
    gameState.gameStatus,
  ]);

  return {
    game: gameRef.current,
    gameState,
    isConnected,
    drawCard,
    handleSquareClick,
    onDrop,
    playRandomValidMove,
    // newGame,
    isInCheck: gameRef.current.inCheck(),
    resolvePromotion,
    cancelPromotion
  } as const;
}
