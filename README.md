# Reizen Markeren NS

This is an independent project. It is not made or approved by NS.

This Chromium extension marks the journeys of one month as "WoonWerk", "Zakelijk" or "Prive" in Mijn NS Zakelijk.

![The panel of the extension shows the day count and the journeys to mark. The data in this example is not real.](store/screenshot.png)

## Install

1. Open `chrome://extensions`.
2. Turn on "Developer mode".
3. Select "Load unpacked" and choose this directory.

After you change the code, select the reload button of the extension. Then reload the NS page.

## Use

1. Log in to Mijn NS Zakelijk. A panel appears at the bottom right.
2. If necessary, select "Ga naar mijn reizen".
3. Select the month, the mark and the number of working days each week. The first time, the defaults are the previous month, "WoonWerk" and 5 days. The extension remembers your mark and your number of working days. It remembers your month until the calendar month changes. Then the default is the previous month again.
4. Select "Toon reizen". The extension reads all pages. Do not use the tab during this time. It counts the travel days with "Reistype: Alle". It lists the journeys to mark with "Reistype: Onbekend".
5. Check the list and the day count. The top of the panel shows the number of train, bus, tram and metro journeys in the month, and the number of items to mark. A line below the day count shows the split, including correction fares and other items. These do not count as journeys. A second row of numbers shows the journeys for each "Reistype": WoonWerk, Zakelijk, Prive and Onbekend. If the month is not over, the panel shows a warning.
6. Select "Markeer N reizen als ...". The button shows the mark. You can still change it with "Markeer als" next to the button. The extension marks the journeys and then checks the month again.

To stop, select "Stop".

To make the panel small, select "–" in the title bar. Select "+" to open it again. The panel opens by itself when it shows the list, a result or an error.

To see a part of the NS page below the panel, drag the title bar to another place. The extension remembers the place. Double-click the title bar to put the panel back at the bottom right.

## Warnings

- The extension marks only journeys with no selection ("Reistype: Onbekend"). It does not change journeys that are "Zakelijk", "Prive" or "WoonWerk". NS gives no way to clear a mark, so check the mark before you confirm.
- The day count includes all travel, also journeys that are "Prive".
- The day count does not subtract public holidays, vacation or sick days.
- The extension depends on the structure of the NS website.
- We did not check if the NS terms of use permit automation.

## Data and permissions

The extension runs only on `https://www.ns.nl/mijnnszakelijk/*` and asks for no other permissions. It sends no data. It keeps its progress in the session storage of the tab. In the local storage of the NS website, it keeps your month, your mark, your number of working days, the minimised state and the place of the panel.

## Status

The extension works on the NS website. NS can change the website, so check the result after a run.

## Publish

1. Run `./package.sh`. It makes `dist/reizen-markeren-ns-<version>.zip`.
2. Upload the ZIP in the Chrome Web Store developer dashboard.
3. Use the texts in `store/listing.md` and the image `store/screenshot.png`.
4. Put `store/privacy.md` on a public URL and give that URL in the dashboard.

For each new upload, increase `version` in `manifest.json`.

## License

[MIT](LICENSE)
