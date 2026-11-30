export const GAME_MODES = {
  elimination: {
    id: 'elimination',
    name: 'Csapatkiiktatás',
    shortName: 'Kiiktatás',
    description: 'Iktasd ki az ellenfél összes harcosát.',
  },
  ctf: {
    id: 'ctf',
    name: 'Zászlórablás',
    shortName: 'Zászlórablás',
    description: 'Szerezd meg az ellenség zászlaját és vidd a bázisod körüli 4 kijelölt mező egyikére! Saját zászló mezőjére nem léphet a tulajdonos csapat, az elejtett zászló a földön marad.',
  },
  breakthrough: {
    id: 'breakthrough',
    name: 'Átjutás',
    shortName: 'Átjutás',
    description:
      'A felállási zónákon kívül minden járható (csapdázható) mezőn 50% eséllyel semleges csapda van. Akkor nyersz, ha az összes élő harcosod az ellenfél felállási zónájában van, és létszámuk nem kevesebb az ellenfél élő harcosainál.',
  },
  koth: {
    id: 'koth',
    name: 'A domb királya',
    shortName: 'Domb királya',
    description: 'Tartsd a 3 kijelölt pontot: minden kör elején +1 pont jár pontonként. Az első 6 pontos csapat nyer!',
  },
};

export const MODE_LIST = [
  GAME_MODES.elimination,
  GAME_MODES.ctf,
  GAME_MODES.breakthrough,
  GAME_MODES.koth,
];
