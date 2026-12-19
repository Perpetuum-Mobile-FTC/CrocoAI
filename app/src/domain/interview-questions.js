// Interview question bank (docs/design-portofoliu.md §4). Source: FIRST Tech Challenge "Judging Question Bank",
// revision 26-27.1 (Initial 2026-27 Season Release), https://ftc-resources.firstinspires.org/ftc/event/question-bank
// (downloaded 2026-12-19). `en` = the official wording (follow-up bullets joined with " / "), `ro` = our translation.
// At each event the Judge Advisor picks one MCI and one TA question that every team gets first (manual §6.1.2).
// A new revision -> update SOURCE and the list; ids stay stable so the rehearsal log keeps its history.

const SOURCE = {
  title: "FIRST Tech Challenge — Judging Question Bank",
  revision: "26-27.1",
  url: "https://ftc-resources.firstinspires.org/ftc/event/question-bank",
  official: true,
};

// Award keys = domain/portfolio.js AWARD_KEYS, plus the Judges' Choice section of the bank.
const EXTRA_LABELS = { judges_choice: "Judges' Choice" };

const Q = (id, award, en, ro) => ({ id, award, en, ro });

const QUESTIONS = [
  Q("think-1", "think", "Can you walk us through your brainstorming process? / Did you use trade-off or cost/benefit analysis, and what methods proved a design would work?",
    "Ne puteți descrie procesul de brainstorming? Ați folosit analize de compromis sau cost/beneficiu și ce metode au dovedit că un design funcționează?"),
  Q("think-2", "think", "How did your team improve or iterate on your robot throughout the season? / Did you ever start over? / What data told you a change was needed?",
    "Cum ați îmbunătățit robotul pe parcursul sezonului? Ați luat-o vreodată de la capăt? Ce date v-au arătat că e nevoie de o schimbare?"),
  Q("think-3", "think", "Can you describe your engineering design process?",
    "Ne puteți descrie procesul vostru de proiectare inginerească?"),
  Q("think-4", "think", "Give us an example of a lesson your team learned while working on your robot this season? / What did you do differently as a result, and how did mentors contribute to that learning?",
    "Dați-ne un exemplu de lecție învățată lucrând la robot sezonul acesta. Ce ați făcut diferit după aceea și cum au contribuit mentorii?"),
  Q("think-5", "think", "How did your team track accomplishments or challenges throughout the season? / What was your biggest of each?",
    "Cum ați urmărit realizările și provocările pe parcursul sezonului? Care a fost cea mai mare din fiecare?"),
  Q("think-6", "think", "Did your team use a method to measure progress to their goals throughout the season? (for example, \"score x number of points by this time in the season\") / How did you know if you were on track?",
    "Ați folosit o metodă de a măsura progresul spre obiective (de ex. „x puncte până la data y”)? De unde ați știut că sunteți pe drumul bun?"),

  Q("connect-1", "connect", "How did your team set your goals and strategies for this season – and are you meeting them? / Has your team brought in new STEM professionals, and have any become mentors? / What have you learned from them?",
    "Cum v-ați stabilit obiectivele și strategiile pentru sezon și le atingeți? Ați adus profesioniști STEM noi, a devenit vreunul mentor? Ce ați învățat de la ei?"),
  Q("connect-2", "connect", "Did your team create a learning plan this season? / How did you decide what's on it or, if not, how did you figure out what training was needed?",
    "Ați făcut un plan de învățare sezonul acesta? Cum ați decis ce intră în el sau, dacă nu, cum ați aflat de ce instruire era nevoie?"),
  Q("connect-3", "connect", "What skills has your team learned by being a part of the team, and what impact has that had?",
    "Ce abilități ați învățat fiind parte din echipă și ce impact au avut?"),
  Q("connect-4", "connect", "How does your team collaborate with other FIRST teams locally or online? / How do you choose what to work on together, and what have you learned?",
    "Cum colaborați cu alte echipe FIRST, local sau online? Cum alegeți la ce lucrați împreună și ce ați învățat?"),

  Q("reach-1", "reach", "What community service or outreach does your team do, and who organizes it? / What are you trying to accomplish?",
    "Ce activități de outreach sau în comunitate faceți și cine le organizează? Ce încercați să obțineți?"),
  Q("reach-2", "reach", "What has resulted from your outreach – and how has it supported the promotion of FIRST?",
    "Ce rezultate a avut outreach-ul vostru și cum a ajutat la promovarea FIRST?"),
  Q("reach-3", "reach", "How does your team plan its outreach activities to achieve your outreach goals?",
    "Cum vă planificați activitățile de outreach ca să vă atingeți obiectivele?"),
  Q("reach-4", "reach", "Has your team successfully recruited anyone to participate in FIRST? / Can you give us some examples? / What are they doing now?",
    "Ați reușit să recrutați pe cineva în FIRST? Dați-ne exemple. Ce fac acum?"),
  Q("reach-5", "reach", "Do you consider your team to be an ambassador for FIRST? / What does that look like, and what impact are you having?",
    "Vă considerați ambasadori FIRST? Cum arată asta și ce impact aveți?"),
  Q("reach-6", "reach", "How does your team market itself and build awareness of FIRST? / How have you adjusted based on feedback?",
    "Cum vă promovați echipa și cum creșteți vizibilitatea FIRST? Ce ați schimbat după feedback?"),
  Q("reach-7", "reach", "How does your team create and improve its outreach or promotional materials?",
    "Cum vă creați și îmbunătățiți materialele de outreach sau de promovare?"),

  Q("sustain-1", "sustain", "Does your team have a sustainability plan: including how you fundraise, budget, and avoid relying on one or two big income sources? / Can you describe your sustainability plan? / Can you describe how you fundraise, and budget?",
    "Aveți un plan de sustenabilitate: cum strângeți fonduri, cum bugetați și cum evitați dependența de una-două surse mari? Descrieți planul, strângerea de fonduri și bugetul."),
  Q("sustain-2", "sustain", "What risks or constraints could affect your team's future, and how do you plan for them?",
    "Ce riscuri sau constrângeri pot afecta viitorul echipei și cum vă pregătiți pentru ele?"),
  Q("sustain-3", "sustain", "How does your team plan a season (timeline, tools, tracking progress) and how do you balance short-term needs against long-term goals?",
    "Cum planificați un sezon (calendar, unelte, urmărirea progresului) și cum echilibrați nevoile pe termen scurt cu obiectivele pe termen lung?"),
  Q("sustain-4", "sustain", "How are roles, sub-teams, and leadership positions assigned and tracked over a season?",
    "Cum se atribuie și se urmăresc rolurile, sub-echipele și pozițiile de conducere pe parcursul sezonului?"),
  Q("sustain-5", "sustain", "How do you get new members engaged from the start, and how do you grow them into future leaders?",
    "Cum implicați membrii noi de la început și cum îi pregătiți să devină viitori lideri?"),
  Q("sustain-6", "sustain", "Apart from time, what gets in the way of your team's best work and how do you respond to those risks?",
    "În afară de timp, ce vă împiedică să lucrați cel mai bine și cum răspundeți acestor riscuri?"),

  Q("innovate-1", "innovate", "Walk us through your design: / How did you brainstorm and decide what to implement? / Did your goals or process change during the season?",
    "Prezentați-ne designul: cum ați făcut brainstorming și cum ați decis ce implementați? S-au schimbat obiectivele sau procesul în timpul sezonului?"),
  Q("innovate-2", "innovate", "Is there an aspect of your robot that you consider unique or creative?",
    "Există un aspect al robotului pe care îl considerați unic sau creativ?"),
  Q("innovate-3", "innovate", "Which game objectives can your robot reliably achieve? / What criteria did you use to call the design a success? How did your team test for reliability?",
    "Ce obiective de joc poate atinge robotul în mod fiabil? După ce criterii ați declarat designul un succes? Cum ați testat fiabilitatea?"),
  Q("innovate-4", "innovate", "What evolution did your robot go through this season, and what did you learn from what worked and didn't?",
    "Prin ce evoluție a trecut robotul sezonul acesta și ce ați învățat din ce a mers și ce nu?"),
  Q("innovate-5", "innovate", "What risks or trade-offs did your team identify in the design and what unexpected failures did you encounter or address?",
    "Ce riscuri sau compromisuri ați identificat în design și ce defecțiuni neașteptate ați întâlnit sau rezolvat?"),
  Q("innovate-6", "innovate", "Can you tell us what evolution or iteration that your robot features took this season? / Did your team use any process for determining what changes to make?",
    "Ce iterații au avut funcțiile robotului sezonul acesta? Ați folosit un proces ca să decideți ce schimbați?"),
  Q("innovate-7", "innovate", "(Not for Initial Interviews) Can you share any CAD drawings or sketches or photos that highlight your design evolution?",
    "(Nu la interviul inițial) Ne puteți arăta desene CAD, schițe sau poze care arată evoluția designului?"),

  Q("control-1", "control", "What sensors and hardware did you use: what worked, what didn't, and how did you [decide]?",
    "Ce senzori și ce hardware ați folosit: ce a mers, ce nu și cum ați decis?"),
  Q("control-2", "control", "Tell us about your code: / What libraries or custom routines did you write? / Which software choices worked or didn't?",
    "Povestiți-ne despre cod: ce biblioteci sau rutine proprii ați scris? Ce alegeri de software au mers și care nu?"),
  Q("control-3", "control", "How does your robot: / Know where it is on the field? / Control acquisition of scoring elements? / Measure and control the speed of the motors?",
    "Cum își dă seama robotul unde e pe teren? Cum controlează preluarea elementelor de joc? Cum măsoară și controlează viteza motoarelor?"),
  Q("control-4", "control", "What specific game tasks was your control system built to solve? / What did you automate for Auto and/or Teleop?",
    "Ce sarcini de joc rezolvă sistemul vostru de control? Ce ați automatizat în Autonom și/sau TeleOp?"),
  Q("control-5", "control", "Walk us through the engineering process your team followed to develop your robot's most complex autonomous routine or control feature? / Did you find that it worked well for your team? / What was the biggest obstacle or failure your team encountered? / How did your team measure reliability?",
    "Descrieți procesul prin care ați dezvoltat cea mai complexă rutină autonomă sau funcție de control. A mers bine? Care a fost cel mai mare obstacol? Cum ați măsurat fiabilitatea?"),

  Q("design-1", "design", "How did your team arrive at the overall design of your robot? / What tools did you use? / What game/design strategies did you set out to meet?",
    "Cum ați ajuns la designul general al robotului? Ce unelte ați folosit? Ce strategii de joc/design ați urmărit?"),
  Q("design-2", "design", "How does your team measure whether a design decision actually meets your goals? / How do you document and plan around those goals?",
    "Cum măsurați dacă o decizie de design chiar vă atinge obiectivele? Cum le documentați și planificați?"),
  Q("design-3", "design", "Did your team look at how components work together as a system, and how did you balance functionality, simplicity, and reliability against each other?",
    "V-ați uitat la cum lucrează componentele împreună, ca sistem? Cum ați echilibrat funcționalitatea, simplitatea și fiabilitatea?"),
  Q("design-4", "design", "What specific problem came up this season that changed your current design? / What did your team choose to optimize when you could not do everything?",
    "Ce problemă concretă a apărut sezonul acesta și v-a schimbat designul? Ce ați ales să optimizați când nu puteați face totul?"),
  Q("design-5", "design", "Did your design originate from an existing concept (e.g., in industry, another sport, or a previous season), or something novel? / Did your team have to compromise or change any of your goals to make it work?",
    "Designul vine dintr-un concept existent (industrie, alt sport, sezon trecut) sau e ceva nou? A trebuit să faceți compromisuri sau să schimbați obiective?"),

  Q("jc-1", "judges_choice", "Tell us your story – how is your team making a difference through FIRST?",
    "Spuneți-ne povestea voastră: cum faceți o diferență prin FIRST?"),
  Q("jc-2", "judges_choice", "Can you give us a couple of examples to tell us what it has meant to you to be on a FIRST team?",
    "Dați-ne câteva exemple despre ce a însemnat pentru voi să fiți într-o echipă FIRST."),
  Q("jc-3", "judges_choice", "Can you tell us about a challenge that helped your team to grow or change?",
    "Povestiți-ne o provocare care v-a ajutat echipa să crească sau să se schimbe."),
  Q("jc-4", "judges_choice", "In what ways is your team unique?",
    "Prin ce e unică echipa voastră?"),
  Q("jc-5", "judges_choice", "What is the one thing that we did not ask about that you most want the Judges to know?",
    "Care e lucrul despre care nu v-am întrebat și pe care vreți cel mai mult să-l știe jurații?"),
  Q("jc-6", "judges_choice", "Describe a major failure or setback your team experienced—it could be a robot component failure, a lost grant, or a team conflict. / How did this failure force your team to think differently, leading to an unforeseen positive outcome or discovery that has changed how your team operates?",
    "Descrieți un eșec mare (o componentă a robotului, o finanțare pierdută, un conflict). Cum v-a forțat să gândiți altfel și ce rezultat pozitiv neașteptat a avut?"),
  Q("jc-8", "judges_choice", "(New Team) How did your team quickly bridge the knowledge gap to become competitive?",
    "(Echipă nouă) Cum ați recuperat rapid lipsa de cunoștințe ca să deveniți competitivi?"),
  Q("jc-7", "judges_choice", "(Experienced Team) How did your team's knowledge transfer lead to a part or subsystem that was completely built and owned by a new member?",
    "(Echipă cu experiență) Cum a dus transferul de cunoștințe la o piesă sau un subsistem construit și deținut complet de un membru nou?"),
];

function byId(id) {
  return QUESTIONS.find((q) => q.id === id) || null;
}

module.exports = { SOURCE, QUESTIONS, EXTRA_LABELS, byId };
