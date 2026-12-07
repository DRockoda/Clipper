# Bundled fonts

Downloaded on 2026-12-06 (Roboto to Caveat on 2026-12-07) from [google/fonts](https://github.com/google/fonts) (the files Google
Fonts serves). Each family's licence sits next to it and ships with the app.

| Family | Files | Licence |
| --- | --- | --- |
| Montserrat | `Montserrat-Variable.ttf` (variable, 100–900) | SIL OFL 1.1 (`Montserrat-OFL.txt`) |
| Inter | `Inter-Variable.ttf` (variable, 100–900) | SIL OFL 1.1 (`Inter-OFL.txt`) |
| Poppins | Regular, SemiBold, Bold, ExtraBold, Black | SIL OFL 1.1 (`Poppins-OFL.txt`) |
| Oswald | `Oswald-Variable.ttf` (variable, 200–700) | SIL OFL 1.1 (`Oswald-OFL.txt`) |
| Anton | Regular | SIL OFL 1.1 (`Anton-OFL.txt`) |
| Bangers | Regular | SIL OFL 1.1 (`Bangers-OFL.txt`) |
| Archivo Black | Regular | SIL OFL 1.1 (`ArchivoBlack-OFL.txt`) |
| Luckiest Guy | Regular | Apache 2.0 (`LuckiestGuy-LICENSE.txt`) |
| Bebas Neue | Regular | SIL OFL 1.1 (`BebasNeue-OFL.txt`) |
| Lilita One | Regular | SIL OFL 1.1 (`LilitaOne-OFL.txt`) |
| Roboto | `Roboto-Variable.ttf` (variable, 100–900) | SIL OFL 1.1 (`Roboto-OFL.txt`) |
| Open Sans | `OpenSans-Variable.ttf` (variable, 300–800) | SIL OFL 1.1 (`OpenSans-OFL.txt`) |
| Raleway | `Raleway-Variable.ttf` (variable, 100–900) | SIL OFL 1.1 (`Raleway-OFL.txt`) |
| Rubik | `Rubik-Variable.ttf` (variable, 300–900) | SIL OFL 1.1 (`Rubik-OFL.txt`) |
| Nunito | `Nunito-Variable.ttf` (variable, 200–900) | SIL OFL 1.1 (`Nunito-OFL.txt`) |
| Russo One | `RussoOne-Regular.ttf` | SIL OFL 1.1 (`RussoOne-OFL.txt`) |
| Playfair Display | `PlayfairDisplay-Variable.ttf` (variable, 400–900) | SIL OFL 1.1 (`PlayfairDisplay-OFL.txt`) |
| Pacifico | `Pacifico-Regular.ttf` | SIL OFL 1.1 (`Pacifico-OFL.txt`) |
| Dancing Script | `DancingScript-Variable.ttf` (variable, 400–700) | SIL OFL 1.1 (`DancingScript-OFL.txt`) |
| Caveat | `Caveat-Variable.ttf` (variable, 400–700) | SIL OFL 1.1 (`Caveat-OFL.txt`) |

The OFL allows bundling with software and using the fonts in videos. The fonts may not be sold
on their own. Text rendered into an exported video carries no licence obligation.

The variable fonts are renamed from Google's `Family[axes].ttf` to `Family-Variable.ttf`, since
square brackets in file names trip up some tools. The renderer loads them all at startup
(`apps/desktop/src/renderer/src/fonts.ts`).
