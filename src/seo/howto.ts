/**
 * The turn steps shown on /how-to-play. The page renders them and the HowTo JSON-LD is built from the
 * same list, so the markup always matches what visitors read. Keep in sync with the game code.
 */
export interface TurnStep {
  name: string;
  text: string;
}

export const HOW_TO_PLAY_NAME = 'How to play Card Chess';
export const HOW_TO_PLAY_DESCRIPTION =
  'Card Chess is chess where the playing card you draw decides which piece you may move. Each turn works like this.';

export const TURN_STEPS: TurnStep[] = [
  {
    name: 'Draw',
    text: 'Press “Draw Card” to receive your card or cards for the turn. Depending on the game mode you draw between 1 and 5 cards (quick matchmaking uses 3).',
  },
  {
    name: 'Pick a piece',
    text: 'Choose a piece that one of your cards allows. Its legal moves are highlighted.',
  },
  {
    name: 'Move',
    text: 'Click a highlighted square. The move must be legal in chess, so you can’t leave your own king in check.',
  },
  {
    name: 'Pass the turn',
    text: 'Your opponent draws and the game continues.',
  },
];
