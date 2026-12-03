# Usability study kit: BlockAuth (wallet) vs password login

Status: **prepared, no participant data collected**. Results are produced only by `node bench/sus.mjs analyse`
from real rows in `usability_responses.csv`; with fewer than 10 valid participants it reports the count and no
SUS score.

**Open item before any session:** BlockAuth has no password login (it is wallet-only by design), so the
password condition needs a decision first. The choices are (a) a separate, minimal password-login baseline app
with the same look and the same four tasks, used only for the study, or (b) a password login added to BlockAuth
itself, which changes the product's scope. Until one exists, the password half of the protocol cannot be run.

## 1. Objective

Compare how usable wallet-based sign-in (BlockAuth with a browser wallet) is against a conventional password
login for the same four account tasks, using the System Usability Scale (SUS), task completion, time on task,
errors and assistance.

## 2. Design

* Within-subjects: every participant uses both systems.
* Counterbalanced order: odd participant numbers (P01, P03, ...) start with BlockAuth (`BA-PW`), even numbers
  start with password login (`PW-BA`). Recruit an even number (10, 12 or 14) so both orders have the same size.
* Sample: 10-15 adults, recruited by open invitation (for example a class or department mailing list). No
  incentive that depends on performance.
* The same facilitator, laptop, browser (Chrome) and network for every session.
* Before the BlockAuth half, the facilitator installs MetaMask and creates a fresh, empty wallet account for the
  participant. BlockAuth pays the registration transaction, so the wallet needs no funds. Wallet installation
  is therefore not timed. Record this as a limitation: it favours BlockAuth.

## 3. Consent and briefing (read aloud, participant signs or ticks)

> You are invited to try two ways of signing in to a website and tell us how easy they were. It takes about
> 25 minutes. We are testing the systems, not you; there are no wrong answers. We record whether each task was
> finished, how long it took, how many mistakes and how much help were needed, and your answers to two short
> questionnaires. We do not record your name, e-mail, screen or voice. Your answers are stored under a code
> such as P07. You may stop at any time without giving a reason, and ask for your answers to be deleted until
> the study data are analysed. Do you agree to take part?

Check whether your institution requires ethics approval for a study of this kind before recruiting.

## 4. Tasks (same four for both systems, same wording)

| # | Task given to the participant | Counts as done when |
|---|---|---|
| T1 register | "Create an account." | The account page shows the new account |
| T2 sign in | "You have been signed out. Sign in again." | The dashboard is shown |
| T3 sign out | "Sign out." | The start page is shown and the account page needs a new sign-in |
| T4 revoke | "You signed in on a second device that was lost. End that device's session from this one." (The facilitator signs in on a second browser first.) | The other session is listed as ended (BlockAuth: Account security, "Sign out other sessions") |

## 5. Procedure per participant

1. Consent, then briefing (section 3).
2. First system (by order): T1-T4. Timing starts when the facilitator says "go" and stops when the "done"
   condition is visible. A task not done within 5 minutes is stopped and recorded as not done (`0`) with its
   time as 300.
3. SUS questionnaire for that system (section 6), on paper or a form, without discussion.
4. Second system: T1-T4, then its SUS questionnaire.
5. Facilitator enters the row in `usability_responses.csv`.

Errors: a wrong action the participant had to undo, or an error message caused by the participant. Assists:
every time the facilitator helps. The only help allowed is to repeat the task wording, then (after 2 minutes
stuck) the one scripted hint "Look for the button that mentions <task>". The same rule applies to both systems.

## 6. SUS questionnaire (standard wording; 1 = strongly disagree, 5 = strongly agree)

Tell the participant which system the questionnaire is about ("the system" = BlockAuth, or = the password site).

1. I think that I would like to use this system frequently.
2. I found the system unnecessarily complex.
3. I thought the system was easy to use.
4. I think that I would need the support of a technical person to be able to use this system.
5. I found the various functions in this system were well integrated.
6. I thought there was too much inconsistency in this system.
7. I would imagine that most people would learn to use this system very quickly.
8. I found the system very cumbersome to use.
9. I felt very confident using the system.
10. I needed to learn a lot of things before I could get going with this system.

Scoring: odd items (answer - 1), even items (5 - answer), sum x 2.5, range 0-100. A SUS score is not a
percentage of satisfied users.

## 7. Data file `usability_responses.csv`

One row per participant, header exactly as in the file. `participant_id` P01..P15, `order` BA-PW or PW-BA,
`session_date` YYYY-MM-DD; for each system prefix (`ba_`, `pw_`): `<task>_done` 0/1, `<task>_seconds`,
`errors`, `assists`, `sus1`..`sus10` (1-5). No names, e-mails or free text.

## 8. Analysis (`node bench/sus.mjs analyse`)

Per participant SUS for each system; per system n, mean, median, SD and 95 % confidence interval (Student t);
the paired difference; the exact two-sided Wilcoxon signed-rank test (suitable for small n); task completion
rates and times; errors and assists. Rows that fail validation are listed and left out, never repaired.
The scorer is checked by `node --test bench/sus.test.mjs` against hand-calculated cases.
