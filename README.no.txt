Følg en Flashforge Adventurer fra Homey, over ditt eget nett.

Skriveren snakker en liten tekstprotokoll på port 8899 og serverer kameraet
sitt på port 8080. Ingenting forlater huset: ingen skykonto, ingen
Flashforge-innlogging og ingen spørring mot en fjern tjener.

DETTE FÅR DU

Status, temperatur på dyse og byggeplate, framdrift, lagtall og navnet på
jobben som går, alt på enhetssiden og med graf i Insights der en graf gir
mening.

Gjenstående tid regnes ut her. Skriveren oppgir hvor langt den er kommet,
men aldri hvor lenge det er igjen, så appen måler hvor fort prosenten
stiger og gjør det om til minutter. Den legger en minste kvadraters linje
gjennom et glidende vindu framfor å dele brukt tid på prosent, fordi de
første lagene er trege og infill er raskt - et naivt tall spretter.

KAMERAET

Det innebygde kameraet dukker opp som kamerabilde på enheten, og flowkortet
«Ta et kamerabilde» gir tilbake en bildebrikke du kan legge ved et varsel -
et bilde av platen i det øyeblikket utskriften blir ferdig. Et kort som gir
noe tilbake er et avansert kort, så det lever i Advanced Flows;
ferdig-utløseren bærer bildet sitt også i en vanlig Flow.

Kameraet betjener én seer om gangen. Det er en begrensning i skriveren, ikke
i denne appen, og det er den vanlige grunnen til at Flashforge-appen ikke
viser noe: noe annet har allerede strømmen. Appen henter derfor bare et
bilde når noen faktisk ser på, og slipper taket med det samme.

AVLESNINGER TAR IKKE OVER SKRIVEREN

Flashforge-skrivere gir kontroll til ett program om gangen. Denne appen
leser status, temperatur og framdrift uten å be om kontroll, og tar den bare
i det øyeblikket den må endre noe - lys, temperatur, pause, fortsett, stopp
- og slipper den igjen. FlashPrint, Flashforge-appen og skriverens eget
panel fortsetter å virke ved siden av Homey.

FLOWS

En utskrift starter, settes på pause, passerer en valgt prosent eller blir
ferdig. Ferdig-kortet bærer både jobbnavnet og et kamerabilde.

Skriveren slutter å svare, som utløses én gang etter flere bommede
avlesninger framfor ved et enkelt hikk.

Betingelser for om skriveren skriver, hva statusen er, og om framdriften er
forbi et gitt punkt.

Handlinger for å pause, fortsette og stoppe en utskrift, slå lyset av eller
på, forvarme dyse og plate, ta et kamerabilde, og starte en fil som
allerede ligger på skriveren.

Å FINNE SKRIVEREN

Appen leter etter skrivere selv når du legger til en enhet. Dukker ikke din
opp - noen nett blokkerer kringkastingen den bygger på - skriver du inn
IP-adressen i stedet. Gi skriveren en fast adresse i ruteren uansett, så den
ikke flytter seg og tar enheten med seg.

TESTET PÅ

Adventurer 4, fastvare v2.3.3. Protokollen deles av Adventurer 3- og
4-familiene og Guider-serien, så de bør virke; nyere Adventurer 5M og AD5X
bruker et annet API og støttes ikke.
