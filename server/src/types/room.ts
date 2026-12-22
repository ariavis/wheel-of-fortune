export type Player = {
    id: string;
    nick: string;
    socketId: string;
    points: number;
    pointsInRound: number,
    active: boolean
}

export type Room = {
    code: string;
    name: string;
    players: Player[];
    hostId: string;
    current: number; //which player's turn
    round: number;
    roundsTotal: number;
    currentPhrase: string;
    category: string;
    guessedLetters: Set<string>;
    failedGuesses: string[];
    state: "waiting" | "playing" | "finished";
    turnState: "init" | "spinning" | "spin" | "guess" | "result";
    consonantsLeft: boolean,
    vowelsLeft: boolean,
    spinPrize: number,
    drawnIndex: number
} | null

export type RoundState = {
    currentPlayer: Player,
    round: number,
    roundsTotal: number,
    category: string,
    guessedLetters: string[],
    guessedLayout: Letter[],
    turnState: "init" | "spin" | "guess" | "result";
}

export type Result = {
    guessedLetter: string,
    guessedLayout: Letter[],
    guessedQuantity: number
}

export type Letter = {
    content: string,
    new: boolean,
}