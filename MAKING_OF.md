# Making of Zakelijk Markeren voor Mijn NS

This extension was made with [Claude Code](https://claude.com/claude-code) (model: Claude Sonnet 5.5) in one chat session in December 2026. The user gave the direction and checked the results on the NS website. Claude wrote the code and the documentation.

## The question

Each month, business train journeys in Mijn NS Zakelijk must be marked as "Zakelijk". This takes many clicks. Can we automate it?

## The path

1. **Search for existing tools.** A limited search on GitHub and the web found no tool that does this.
2. **Read the page.** Claude had no browser access at first. The user ran small JavaScript snippets in the browser console and pasted the HTML.
3. **Extension.** It runs in the normal browser of the user, so the user logs in as usual.
4. **Review first.** It shows the full list and a day count, and marks only after confirmation.
5. **Chrome Web Store.** An icon, a listing text, a privacy statement, a screenshot and a name that does not suggest that NS made it.
6. **Only open journeys.** Claude got browser access and checked that "Reistype: Onbekend" shows only journeys without a selection. The extension now marks only these.

## What went wrong

- **Marking failed.** An early run reported no problem on each page, and found at the end that no journey was "Zakelijk".
- **Probable cause.** The "Markeer Alles" link loads the full page again. The code did not wait for the new page. It only checked that a link was gone, which is also true while a page loads. This cause is not proven.
- **Weak tests.** The mock pages were simpler and faster than the real website. They passed while the real run failed.
- **Wrong assumption.** Claude said that "Prive" is probably the default for a new journey. It is not.

## Decisions

- Each click loads a new page. The extension keeps its progress per tab and takes one step on each loaded page.
- "Markeer Alles" changes every journey in view, so the extension filters on "Onbekend" first.
- NS gives no way to clear a selection, so the extension does not change an existing one.

## Lessons

- Check for the state that you want ("Zakelijk" is on), not for the absence of something.
- A test on a mock page does not show that the code works on the real website.
- Look at the network traffic early. It showed the page reload at once.
