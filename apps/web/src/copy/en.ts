/**
 * Every word the UI shows, in English. Keep whole sentences in one entry: word order differs
 * between languages. Components read copy through `@/copy`, never from this file directly.
 */
export const en = {
  /** The locale numbers and dates are formatted in (BCP 47). */
  locale: 'en-US',
  shell: {
    /** The product name as the header's wordmark sets it: two weights, no space between. */
    wordmark: ['Job', 'Deputy'],
    /** The label under the wordmark (no full stop: it is a label, not a sentence). */
    tagline: 'Your job search partner',
  },
  landing: {
    /** #563: the split hero's words, top to bottom (the film is on their right). */
    /** #603: the home page's title and description, in the browser tab and search results. */
    tabTitle: 'JobDeputy: your AI job search partner',
    /** #605: what the picture on a shared link shows (public/social/jobdeputy.png). */
    socialImageAlt:
      'JobDeputy: your job search, from the AI you already use. The panda sits on the JobDeputy logo.',
    metaDescription:
      'Use JobDeputy from Claude and other AI assistants, or on the web. It finds the jobs that fit you, tailors your résumé for each one and fills in the forms. You click Submit.',
    /** The small label above the title. */
    label: 'AI job search partner',
    /** The page title, in its two lines (each kept whole where it fits; the last underlined). */
    titleLines: ['Job hunting is a full-time job.', 'Let your deputy do it.'],
    subtitle:
      'It finds the jobs that fit you, tailors your résumé for each one and fills in the forms. You just click Submit.',
    getStarted: 'Get started free',
    signIn: 'Sign in',
    /** The trust signal under the buttons, with a shield: nothing goes without you. */
    youApprove: 'You approve everything',
    /** #408: a log-in or sign-up that didn't finish (sign-in-problem.tsx). */
    signInProblem: { retry: 'Try again', dismiss: 'Dismiss' },
    /** #1249: the home page's note after the account was deleted. */
    accountDeleted: {
      title: 'Your account is being deleted.',
      line: 'You’re signed out, and everything in it is being erased. You can start again whenever you like.',
      create: 'Create account',
      dismiss: 'Dismiss',
    },
    /**
     * The hero's film (hero-film.tsx): four chapters, each with its button name, what the deputy
     * says, and his status; then the words drawn inside it (decorative: the label says it all).
     */
    film: {
      label:
        'The JobDeputy panda sorts jobs, tailors a résumé, applies once you approve, and keeps searching while you sleep.',
      chaptersLabel: 'How your deputy works',
      chapters: [
        { name: 'Finds jobs', speech: 'Only the ones that fit.', status: 'Finding jobs' },
        { name: 'Tailors résumé', speech: 'Cut to fit the job.', status: 'Tailoring' },
        { name: 'Quick apply', speech: 'You approve. I send it.', status: 'Applying' },
        { name: 'Works 24/7', speech: 'Working while you sleep.', status: 'On duty 24/7' },
        {
          name: 'Good morning',
          speech: 'Morning! Your matches are ready.',
          status: 'Ready for you',
        },
      ],
      finds: {
        cards: [
          { title: 'AI Engineer', where: 'Hybrid · NY' },
          { title: 'Sales Lead', where: 'Remote' },
          { title: 'Platform Eng.', where: 'Remote, US' },
          { title: 'Data Engineer', where: 'Remote' },
        ],
        fits: 'FITS ✓',
        skip: 'SKIP ✕',
        trayLabel: 'KEPT FOR YOU',
        tray: 'Top 3 roles',
      },
      tailors: {
        resume: 'Résumé',
        keywords: ['+ Go, gRPC', '+ Postgres', '+ Led 6 engineers'],
        match: 'ATS MATCH',
      },
      applies: {
        site: 'JOB SITE',
        application: 'Application',
        approve: 'Approve & send',
        approved: '✓ You approved',
      },
      keepsGoing: {
        label: 'GOOD MORNING ☀',
        matches: '5 new matches',
        jobs: ['Frontend Eng.', 'ML Engineer', 'DevOps Lead'],
        fit: '{percent}% fit',
      },
    },
    /** The header's links to the page's sections (from laptops up). */
    nav: {
      label: 'Sections',
      features: 'How it works',
      integrations: 'Integrations',
      tools: 'Free tools',
    },
    /** The header's day and night switch (day-night.tsx). */
    mode: { toNight: 'Switch to night mode', toDay: 'Switch to day mode' },
    /** The free tools band (free-tools.tsx): what anyone can use without an account. */
    freeTools: {
      eyebrow: 'FREE · NO SIGN-UP',
      title: 'Put your deputy to work. Free.',
      body: 'Nothing to install, nothing kept. Your résumé is read in your browser.',
      speech: 'Give me a résumé. I’ll show you.',
      working: 'Working',
      done: 'Done',
      ats: {
        name: 'ATS résumé checker',
        line: 'What an applicant tracking system reads, your match score, and the keywords you miss.',
        steps: [
          'Reading résumé.pdf',
          'Pulling 24 keywords from the job post',
          '18 matched · 6 missing',
          'Match score: 78%',
        ],
        cta: 'Check my résumé',
      },
      coverLetter: {
        name: 'Cover letter',
        line: 'A first draft from the job post, and your résumé if you add it: your own lines, nothing made up.',
        steps: [
          'Reading the job post',
          'Finding the skills they ask for on your résumé',
          'Writing it in the tone you choose',
          'Draft ready for you to finish',
        ],
        cta: 'Write a cover letter',
      },
      templates: {
        name: 'Résumé templates',
        line: 'Clean, ATS-friendly layouts. Drop your résumé and it drops straight in.',
        steps: [
          'Reading your résumé',
          'Finding its sections',
          'Laying it out in your design',
          'Ready to download as PDF',
        ],
        cta: 'Pick a template',
      },
    },
    /** Under the hero: the apps a person can use JobDeputy from (strips.tsx). */
    integrations: {
      eyebrow: 'Works with your AI',
      title: 'Applying to 100 jobs manually?\nThose days are over.',
      body: 'Use your Deputy with any AI. It does it in minutes.',
      label: 'Apps that work with JobDeputy',
      /**
       * The strip over the chat (strips.tsx): things people ask their deputy, in the app they use. An
       * app the chat demo shows asks exactly what its chat asks (demo.chats, a test keeps them equal).
       */
      asks: [
        { app: 'ChatGPT', ask: 'Find me AI engineer jobs in London and tailor my résumé.' },
        { app: 'Gemini', ask: 'Which of my saved jobs fit me best this week?' },
        { app: 'Claude', ask: 'Write a cover letter for the data engineer role.' },
        { app: 'Claude Code', ask: 'jobdeputy crawl https://careers.example.com' },
        { app: 'Cursor', ask: 'Which applications haven’t replied in two weeks?' },
        { app: 'VS Code', ask: 'Only keep jobs I can get a visa for' },
        { app: 'Gemini CLI', ask: 'Write a cover letter that doesn’t sound like AI' },
        { app: 'Chrome extension', ask: 'Fill this Greenhouse form from my profile' },
        { app: 'Perplexity', ask: 'Which of my applications need a follow-up?' },
        { app: 'Grok', ask: 'Fill in this application for me.' },
        { app: 'Meta AI', ask: 'Where do all my applications stand this week?' },
        { app: 'Any MCP app', ask: 'What did you find while I was asleep?' },
      ],
      asksLabel: 'Things people ask their deputy',
      now: 'Available now',
      tags: {
        connector: 'Chat',
        mcpServer: 'Terminal',
        soon: 'Coming soon',
        remote: 'Any AI app',
        extension: 'Fills forms',
        forms: 'Applies for you',
      },
      /** A made-up chat (chat-demo.tsx): someone asks their AI, JobDeputy does the work. */
      demo: {
        tool: 'Using JobDeputy',
        planning: 'Planning {count} steps',
        approvalLine: 'Nothing is sent until you approve.',
        review: 'Review',
        approve: 'Approve',
        /** One conversation per screen, in the order of ASSISTANT_THEMES (brand-logos.ts). */
        chats: [
          {
            ask: 'Find me AI engineer jobs in London and tailor my résumé.',
            steps: ['Searched 3 job sites', 'Kept the best 3 of 12', 'Tailored your résumé'],
            reply: '3 roles are ready, each with a tailored résumé.',
            result: {
              title: 'Top 3 for you',
              rows: [
                ['AI Engineer', 'Northwind · London', '92%'],
                ['Platform Engineer', 'Globex · Hybrid', '87%'],
                ['Senior API Engineer', 'Acme · Remote', '81%'],
              ],
            },
          },
          {
            ask: 'Which of my saved jobs fit me best this week?',
            steps: ['Read your 24 saved jobs', 'Scored each one', 'Pinned the top 3'],
            reply: 'Your top 3 are pinned in Jobs for you.',
            result: {
              title: 'Fit this week',
              rows: [
                ['Platform Engineer', '92'],
                ['Site Reliability Engineer', '84'],
                ['Data Engineer', '71'],
              ],
            },
          },
          {
            ask: 'Write a cover letter for the data engineer role.',
            steps: ['Read the job description', 'Matched 6 achievements', 'Drafted one page'],
            reply: 'Your letter is ready to edit.',
            result: {
              title: 'Cover letter · Data Engineer',
              rows: [
                ['Dear hiring team,'],
                ['For three years I have built the data pipelines that…'],
                ['…which is why your platform team stood out to me.'],
              ],
            },
          },
          {
            ask: 'Which of my applications need a follow-up?',
            steps: ['Checked 9 applications', '2 silent for 10 days', 'Drafted 2 follow-ups'],
            reply: 'Both follow-ups are ready for you to send.',
            result: {
              title: 'Drafts',
              rows: [
                ['To: Globex Recruiting', 'Following up on my application'],
                ['To: Acme Talent', 'Checking in on the Data Engineer role'],
              ],
            },
          },
          {
            ask: 'Fill in this application for me.',
            steps: ['Opened the form', 'Filled 18 of 20 fields', 'Flagged 2 for you'],
            reply: 'Check it, then click Submit yourself.',
            result: {
              title: 'Application form',
              rows: [
                ['Full name', 'Filled'],
                ['Résumé', 'Filled'],
                ['Work authorization', 'You answer'],
                ['Salary expectation', 'You answer'],
              ],
            },
          },
          {
            ask: 'Where do all my applications stand this week?',
            steps: ['Checked 12 applications', 'Moved 3 to Shortlisted', 'Set 2 reminders'],
            reply: 'Your tracker is up to date.',
            result: {
              title: 'Your tracker',
              rows: [
                ['Applied', '7'],
                ['Shortlisted', '3'],
                ['Interview', '2'],
              ],
            },
          },
          {
            ask: 'jobdeputy crawl https://careers.example.com',
            steps: ['Crawl queued · job 7f3a', 'Read 48 jobs, 5 fit', 'Saved 5 roles'],
            reply: '✓ Done in 41s. 5 roles saved to Jobs for you.',
            result: {
              title: 'crawl careers.example.com',
              rows: [
                ['pages', '48/48'],
                ['fit', '5 of 48'],
                ['saved', '5 → Jobs for you'],
              ],
            },
          },
        ],
        summary:
          'Example: you ask your AI to find AI engineer jobs in London; JobDeputy searches, keeps the best 3 and tailors your résumé, then waits for your approval.',
      },
    },
    /** "From chaos to handled" (intro.tsx): the mess of job hunting, then the deputy handling it. */
    intro: {
      eyebrow: 'Before your deputy',
      title: '47 tabs open. 5 résumé versions. Which one did you send?',
      line: 'JobDeputy handles all of it, so you don’t have to.',
      summary:
        'Without help, job hunting means dozens of tabs, résumé versions and forms. JobDeputy reads the pages, keeps the 3 roles that fit, tailors your résumé and fills the form, then waits for your approval.',
      /**
       * The story, in one browser window on one night (intro.tsx). The job sites are only tab
       * titles, the way people have them open; the companies in forms and mail are made up.
       */
      tabsOpen: 'Tabs open:',
      /** Beside the 8 pages and the 10 faded tabs: the rest of the 47. */
      moreTabs: '+29 more tabs',
      tabCounts: ['23', '31', '47'],
      clock: ['23:58', '00:04', '00:12'],
      /**
       * The tabs of the mess (intro.tsx): a site, the job page open in it, its details, and what
       * makes it a worry (still loading, unread, an Easy Apply, "did I apply?"). Companies made up.
       */
      tabs: [
        {
          site: 'LinkedIn',
          title: 'AI Engineer · Northwind',
          meta: 'Remote · 214 applicants',
          flag: 'Easy Apply',
        },
        {
          site: 'Indeed',
          title: 'ML Engineer jobs in London',
          meta: '1,284 results',
          flag: 'loading',
        },
        { site: 'Naukri', title: 'Full Stack Developer · Pune', meta: '₹18–24 LPA', flag: '3 new' },
        {
          site: 'Northwind',
          title: 'Careers · Apply · step 2 of 5',
          meta: 'careers.northwind.com',
          flag: 'Applied?',
        },
        {
          site: 'Glassdoor',
          title: 'Acme reviews · Interviews',
          meta: '3.9 ★ · 412 reviews',
          flag: 'Saved',
        },
        {
          site: 'Wellfound',
          title: 'Founding AI Engineer',
          meta: 'Seed · $160k + equity',
          flag: 'Applied?',
        },
        {
          site: 'Acme',
          title: 'Machine Learning Engineer',
          meta: 'Hybrid · closes Fri',
          flag: 'loading',
        },
        {
          site: 'Google',
          title: 'ai engineer jobs near me',
          meta: 'About 2,140,000 results',
          flag: '9 tabs',
        },
      ],
      tabCalm: 'Applications · JobDeputy',
      url: 'careers.northwind.com/apply',
      urlCalm: 'jobdeputy.com/applications',
      form: {
        title: 'Apply · AI Engineer',
        fields: [
          { label: 'Full name', value: 'Alex Morgan' },
          { label: 'Email', value: 'alex@example.com' },
          { label: 'Work history', value: 'Platform Engineer · 4 years' },
          { label: 'Why this role?', value: 'I built the payments API your team runs on…' },
        ],
        expired: 'Session expired. Start again.',
        submit: 'Submit application',
        sent: 'Sent',
        yourClick: 'Your click',
      },
      files: ['resume_v3_FINAL.pdf', 'resume_v4_final_REAL.pdf', 'cover_letter_v2.docx'],
      fileTailored: 'resume_northwind.pdf',
      rejection: {
        from: 'Hiring team',
        subject: 'Update on your application',
        line: 'We’ve decided to move forward with other candidates.',
      },
      shortlist: {
        title: '3 roles that fit',
        line: '47 tabs read',
        rows: [
          {
            role: 'AI Engineer',
            company: 'Northwind',
            fit: '92%',
            resume: 'resume_northwind.pdf',
            sent: 'Sent Mon',
          },
          {
            role: 'Machine Learning Engineer',
            company: 'Acme',
            fit: '88%',
            resume: 'resume_acme.pdf',
            sent: 'Sent Tue',
          },
          {
            role: 'Full Stack Engineer',
            company: 'Globex',
            fit: '85%',
            resume: 'resume_globex.pdf',
            sent: 'Sent Wed',
          },
        ],
      },
      resume: {
        title: 'Tailoring your résumé',
        label: 'ATS match',
        score: '{n}%',
        keywords: ['Go', 'Kubernetes', 'Payments APIs'],
        lines: ['Platform Engineer · 4 years', 'Built and ran the payments API'],
      },
      tracker: {
        columns: ['Applied', 'Shortlisted', 'Interview'],
        card: 'AI Engineer · Northwind',
      },
      invite: {
        from: 'Northwind',
        subject: 'Interview invitation',
        line: 'Thu 14, 3 pm · video call',
      },
      status: 'On it',
      statusDone: 'Done',
      goodnight: 'Goodnight. I’ll keep watch.',
      ready: 'You’re ready for the interview.',
      /** The deputy's thoughts as the story goes: the mess, just before the wand, and the end. */
      thoughts: [
        'So many tabs… which résumé went where?',
        'Leave it to me.',
        'Only the 3 that fit. Tailored and sent.',
      ],
      statuses: ['Sent', 'Viewed', 'Interview Thu'],
      /** #602: his card, ticking through the work after the spell ({tabs}: the tab count). */
      agentTitle: 'Tonight’s job search',
      steps: [
        'Read {tabs} tabs',
        'Kept the 3 that fit',
        'Tailored your résumé',
        'Filled the forms',
        'Tracking every application',
      ],
      /** Under the roles: each one's résumé, when it went, and where it stands. */
      tracking: 'Each role’s résumé, when it went, and where it stands.',
      approve: 'Approve & send',
      resumes: [
        'resume_v1.pdf',
        'resume_v2_final.pdf',
        'resume_v3_FINAL.pdf',
        'resume_v4_final_REAL.pdf',
        'resume_v5_use_this.pdf',
      ],
    },
    /** A still picture of the Jobs for you page (product-sections.tsx); the jobs are made up. */
    matches: {
      title: 'Your whole search, in one place.',
      line: 'How well each job fits, every application, the replies in your inbox and who shortlisted you.',
      summary:
        'The app in turn: your applications, how well each job fits you, the replies in your Gmail, then the top companies that shortlisted you.',
      tabs: ['Applications', 'Jobs for you', 'Email', 'Shortlisted'],
      applications: {
        title: 'Applications',
        line: 'Every role your deputy applied to, with your OK.',
        rows: [
          {
            title: 'Software Engineer, AI',
            company: 'Google',
            when: 'Applied today',
            status: 'Sent',
          },
          {
            title: 'Senior Software Engineer',
            company: 'Microsoft',
            when: 'Applied Mon',
            status: 'Viewed',
          },
          {
            title: 'Production Engineer',
            company: 'Meta',
            when: 'Applied last week',
            status: 'In review',
          },
        ],
      },
      fit: {
        title: 'Jobs for you',
        line: 'The 3 roles that fit you best at each company.',
        rows: [
          {
            title: 'Software Engineer, AI',
            company: 'Google',
            where: 'London · Hybrid',
            fit: 'Strong fit',
            match: '91%',
          },
          {
            title: 'SDE II, Payments',
            company: 'Amazon',
            where: 'Remote',
            fit: 'Good fit',
            match: '84%',
          },
          {
            title: 'iOS Engineer',
            company: 'Apple',
            where: 'Cupertino · On-site',
            fit: 'Stretch',
            match: '72%',
          },
        ],
      },
      email: {
        search: 'Search mail',
        folders: ['Inbox', 'Starred', 'Sent', 'Drafts'],
        unread: '5',
        rows: [
          {
            from: 'Apple Recruiting',
            subject: 'Interview invitation',
            snippet: 'We’d love to schedule a call this week…',
            time: '9:41 AM',
          },
          {
            from: 'Meta Careers',
            subject: 'Next steps for Production Engineer',
            snippet: 'Thanks for applying. Our team would like…',
            time: '8:15 AM',
          },
          {
            from: 'Amazon Jobs',
            subject: 'Your application is moving forward',
            snippet: 'Good news! The hiring team has reviewed…',
            time: 'Yesterday',
          },
          {
            from: 'Google Careers',
            subject: 'Phone screen: pick a time',
            snippet: 'Please choose a slot that works for you…',
            time: 'Yesterday',
          },
          {
            from: 'Microsoft Talent',
            subject: 'You’ve been shortlisted',
            snippet: 'Congratulations, you’re on our shortlist…',
            time: 'Mon',
          },
        ],
      },
      shortlisted: {
        title: 'Shortlisted at top companies',
        line: '5 companies want to talk to you.',
        rows: [
          { company: 'Apple', role: 'iOS Engineer', next: 'Interview Thu' },
          { company: 'Meta', role: 'Production Engineer', next: 'Interview Mon' },
          { company: 'Amazon', role: 'SDE II, Payments', next: 'Call Fri' },
          { company: 'Google', role: 'Software Engineer, AI', next: 'Phone screen' },
          { company: 'Microsoft', role: 'Senior Software Engineer', next: 'Shortlisted' },
        ],
      },
    },
    companies: {
      title: 'Example roles at companies like these',
      /** A role each company in the strip hires for, by the company's name in brand-logos.ts. */
      roles: {
        Google: 'Software Engineer',
        Microsoft: 'Cloud Engineer',
        Amazon: 'SDE II',
        Apple: 'iOS Engineer',
        Meta: 'Production Engineer',
        Netflix: 'Senior UI Engineer',
        Stripe: 'Full Stack Engineer',
        Airbnb: 'Data Scientist',
        Spotify: 'Machine Learning Engineer',
      } as Record<string, string>,
      label: 'Example roles at companies you can apply to',
      /**
       * The finds strip (strips.tsx): made-up rows, not live finds, so each one says so and none
       * shows a time (#1031). The fits are FITS there.
       */
      fit: '{fit}% fit',
      example: 'Example',
      finds: [
        'Spotify',
        'Stripe',
        'Google',
        'Airbnb',
        'Microsoft',
        'Netflix',
        'Apple',
        'Meta',
        'Amazon',
      ],
    },
    journey: {
      eyebrow: 'How your deputy works',
      title: 'From search to interview, handled.',
      body: 'It does the searching, the rewriting and the chasing. You make the calls.',
      ownKey: 'Bring your own AI key:',
      steps: [
        {
          name: 'Finds jobs',
          label: 'Search',
          title: 'Reads every careers page for you.',
          line: 'Paste a link, or let it search. It keeps the 3 roles that fit you best at each company.',
          chips: ['Any careers page', 'Fit score for every role', 'Top 3 per company'],
        },
        {
          name: 'Tailors your résumé',
          label: 'Résumé',
          title: 'An ATS-friendly résumé for every role.',
          line: 'Rewritten from your own résumé to match what each company’s screening software looks for.',
          chips: ['ATS match score', 'Edit or approve every change', 'PDF and Word'],
        },
        {
          name: 'Writes your cover letter',
          label: 'Drafts',
          title: 'A cover letter and answers in your voice.',
          line: 'Drafts for cover letters and application questions, from the answers you’ve saved.',
          chips: [
            'Cover letter per role',
            'Application questions',
            'Never answers legal or consent questions',
          ],
        },
        {
          name: 'Fills in applications',
          label: 'Forms',
          title: 'The form gets filled. You click Submit.',
          line: 'The browser extension fills each application with your details and tailored résumé.',
          chips: [
            'Greenhouse, Lever, Ashby and SmartRecruiters',
            'You review every field',
            'Nothing sent without your click',
          ],
        },
        {
          name: 'Watches your inbox and follows up',
          label: 'Follow-ups',
          soon: 'Coming soon',
          title: 'Never miss a reply.',
          line: 'It spots replies from companies, reminds you to follow up, and drafts the follow-up for you to send.',
          chips: ['Replies spotted', 'Follow-up reminders', 'Drafts, never sends on its own'],
        },
        {
          name: 'Tracks you to the interview',
          label: 'Interviews',
          soon: 'Prep coming soon',
          title: 'Shortlisted? Get ready.',
          line: 'See every application’s stage at a glance, get told when you’re shortlisted, and prepare with questions for that role.',
          chips: ['Application tracker', 'Shortlist updates', 'Interview prep for the role'],
        },
      ],
      /** The words inside the steps' little scenes (decorative). */
      scenes: {
        jobs: ['AI Engineer', 'Data Engineer', 'Product Designer'],
        top3: 'Top 3',
        counter: '48 read → 3 kept',
        keywords: ['+ Go', '+ Postgres'],
        match: '87%',
        matchLabel: 'match',
        dear: 'Dear Acme team,',
        signed: '— Your name',
        fields: ['Name', 'Email', 'Résumé', 'LinkedIn'],
        submit: 'Submit',
        emails: [
          { from: 'Stripe', subject: 'Reply from Stripe' },
          { from: 'Acme', subject: 'Thanks for applying' },
          { from: 'Globex', subject: 'Your application' },
        ],
        followUp: 'Follow up Tue',
        stages: ['Applied', 'Shortlisted', 'Interview'],
        board: ['Data Engineer', 'AI Engineer', 'Platform Engineer'],
      },
    },
    faq: {
      eyebrow: 'FAQ',
      title: 'Questions, answered.',
      items: [
        {
          question: 'Will it apply to jobs without me knowing?',
          answer:
            'No. It finds roles and prepares everything, but no application is sent until you review it and click Submit yourself.',
        },
        {
          question: 'Can recruiters tell my résumé was tailored by AI?',
          answer:
            'Your deputy starts from your own résumé and only reshapes it for what the role asks for, so it still reads like you. You can edit or reject every change before you use it.',
        },
        {
          question: 'Which job sites and application forms does it work with?',
          answer:
            'It reads any company careers page you give it. The browser extension fills in applications on Greenhouse, Lever, Ashby and SmartRecruiters, and leaves the final click to you. SmartRecruiters receives your résumé as soon as it’s added to the form.',
        },
        {
          question: 'Do I need to pay for an AI subscription?',
          answer:
            'JobDeputy is free to start. The AI work runs on your own key from OpenAI, Anthropic or Amazon Bedrock, so you pay your provider only for what you use.',
        },
        {
          question: 'Will it answer questions like visa status or salary for me?',
          answer:
            'It drafts answers from the ones you’ve saved, but it never answers legal or consent questions for you. Those always stay with you.',
        },
        {
          question: 'Can I use it from ChatGPT or Claude?',
          answer:
            'Yes with Claude and Claude Code today, and any app that supports MCP. ChatGPT and Gemini are coming soon.',
        },
        {
          question: 'Who can see my résumé and personal details?',
          answer:
            'Only you. Your data is stored safely in the cloud, encrypted, your AI key is never shared, and you can delete your account and everything in it at any time.',
        },
        {
          question: 'How long does it take to set up?',
          answer:
            'A few minutes. Add the roles you want, upload your résumé and set your rules; your deputy starts finding roles straight away.',
        },
        {
          question: 'Does it work for my field, not just tech?',
          answer:
            'Yes. It reads any company’s careers page and tailors from your own résumé, so it works for any role a company posts: engineering, sales, finance, healthcare and more.',
        },
        {
          question: 'What if I don’t like a tailored résumé?',
          answer:
            'Edit any line, undo a change or keep your original. Nothing is used until you approve it.',
        },
        {
          question: 'Will my current employer find out I’m looking?',
          answer:
            'No. Your deputy only reads public careers pages and never posts or shares your profile. An application goes out only when you click Submit.',
        },
        {
          question: 'Can I use it outside the US?',
          answer:
            'Yes. It works in the US, the UK and India today, finding roles in your own country.',
        },
      ],
    },
    closing: {
      title: 'Your next job, with a deputy.',
      body: 'Set it up in a few minutes: your roles, your résumé, your rules.',
      note: 'Free to start. You always click Submit.',
    },
    stage: {
      setupCardTitle: 'Your setup',
      setupRows: ['Roles', 'Résumé', 'Rules'],
    },
    /**
     * The story's chapters: each step's title and line (the strip under the deputy), what he says
     * in it, and his status. Each plays for 1 s plus 240 ms a word of its title, line and speech
     * (at least 3.4 s), so a longer translation plays longer.
     */
    steps: {
      label: 'How your deputy works',
      items: [
        {
          title: 'Set it up',
          line: 'Your roles, résumé, and rules.',
          speech: 'Tell me what you want.',
          status: 'Setting up',
        },
        {
          title: 'It finds',
          line: 'Roles that fit, from sites you choose.',
          speech: 'I search where you choose.',
          status: 'Finding roles',
        },
        {
          title: 'It applies',
          line: 'Tailored, then applied once you approve.',
          speech: 'I apply once you approve.',
          status: 'Applying',
        },
      ],
    },
    /** The story's controls (a fieldset under the deputy). */
    story: {
      controls: 'Story controls',
      play: 'Play story',
      pause: 'Pause story',
      replay: 'Replay story',
      /** Under reduced motion the story never plays itself; the same button moves one step. */
      advance: 'Advance story',
      previous: 'Previous step',
      next: 'Next step',
      previousTo: 'Previous step: {title}',
      nextTo: 'Next step: {title}',
      /** Read out when someone moves to a step: "Step 2 of 3: It finds". */
      position: 'Step {number} of {total}: {title}',
    },
  },
  /** The boot loader (index.html, which reads these through `{{copy.boot.*}}` slots: html-copy.ts). */
  boot: {
    /** Under the logo while the app loads. */
    status: 'Loading…',
    /** The progress bar's name for screen readers. */
    progressLabel: 'Loading JobDeputy',
    /** Shown once the wait passes 8 s, before the reload link. */
    slow: 'This is taking longer than usual.',
    reload: 'Reload',
    /** Shown instead of loading when the browser runs no scripts. */
    noScript: 'JobDeputy needs JavaScript. Turn it on, then reload.',
    /** Read out once the loader, if it was seen, gives way to the app. */
    ready: 'JobDeputy is ready.',
  },
  /** #434: the screen between a Sign in or Get started free click and the secure sign-in page. */
  handoff: {
    'sign-in': 'Taking you to sign in…',
    'sign-up': 'Taking you to sign up…',
  },
  loading: {
    /** Beside data already on screen while a newer copy loads. */
    refreshing: 'Updating…',
    /** Added once a wait passes 8 s. */
    stillWorking: 'Still working…',
    /** Read out when a region's first load passes 8 s: "Loading your matches. Still working…". */
    stillLoading: '{label}. Still working…',
    /** On a first load paused while the browser is offline. */
    offline: 'Waiting for a connection…',
    /** Read out then: "Opening your search desk. Waiting for a connection…". */
    offlineLoading: '{label}. Waiting for a connection…',
    /** Added to a long background job (a search, a tailoring) once it passes 8 s. */
    background: 'This keeps going in the background. You can leave this page.',
    /** Read out as a progress bar passes each quarter: "Uploading résumé, 50%". */
    progressMilestone: '{label}, {percent}',
  },
  /**
   * #408, #852: a new account's set-up, right after creating it, in two screens: the résumé with
   * the terms, then what was read in it, to confirm or change.
   */
  getStarted: {
    /** #408: a screen's answers didn't save (Continue tries again). */
    saveFailed: 'Your last answers didn’t save. Check your connection.',
    tryAgain: 'Try again',
    step: 'Step {n} of {total}',
    /** Trial: the footer's Help, during the set-up, explains the question on screen. */
    help: {
      title: 'Help with this question',
      more: 'More help',
      close: 'Close',
      steps: {
        name: [
          {
            q: 'Why do you need my name?',
            a: 'It goes on the résumés we tailor and the applications we fill in for you.',
          },
          {
            q: 'Why does the country matter?',
            a: 'It decides the cities, pay and right-to-work questions that follow, and where we look for jobs.',
          },
        ],
        status: [
          {
            q: 'What is this for?',
            a: 'How actively you are looking tells us how many jobs to bring you and how often.',
          },
          { q: 'Can I skip it?', a: 'Yes. You can change it later under You.' },
        ],
        roles: [
          {
            q: 'Which roles should I pick?',
            a: 'Pick every role you would apply for. We only keep jobs that match one of them.',
          },
        ],
        level: [
          {
            q: 'What does the level change?',
            a: 'It filters out jobs far above or below your experience.',
          },
        ],
        work: [
          {
            q: 'What counts as remote or hybrid?',
            a: 'Remote means from anywhere in your country; hybrid means some days in an office near your city.',
          },
        ],
        place: [
          {
            q: 'Why ask for a city and pay?',
            a: 'We keep jobs near your city and drop those that pay below your floor. Leave pay empty to see everything.',
          },
        ],
        right: [
          {
            q: 'Why ask about the right to work?',
            a: 'Some jobs need sponsorship or a work permit. We use your answer to fill in that question on applications.',
          },
        ],
        resume: [
          {
            q: 'What happens to my résumé?',
            a: 'We read it to match jobs and tailor a version for each company. It is never shared without you applying.',
          },
          {
            q: 'Which files work?',
            a: 'PDF or Word. You can add one later under You, then Résumés.',
          },
        ],
        /** #473: the profile check. */
        profile: [
          {
            q: 'Where did these details come from?',
            a: 'From the résumé you uploaded. Check them, change anything, and they go into your profile. You can edit them any time under You.',
          },
        ],
        /** #473: when they can start. */
        start: [
          {
            q: 'Why do you ask when I can start?',
            a: 'Most application forms ask for your notice period. I fill it in for you, and you can change it under You.',
          },
        ],
        terms: [
          {
            q: 'What am I agreeing to?',
            a: 'Our terms and privacy policy. You always click Submit on an application yourself.',
          },
        ],
      },
    },
    back: 'Back',
    skip: 'Skip',
    next: 'Continue',
    finish: 'Continue',
    pickOne: 'Pick one.',
    pickAny: 'Pick all that fit.',
    /**
     * What the deputy says beside each screen. `{name}` is the first name, from the first
     * screen on.
     */
    deputy: {
      name: 'Hi! I’m your deputy. What should I call you?',
      status: 'How hard should I push? Tell me how actively you’re looking.',
      roles: 'Pick your level, then the job titles. I search for each one.',
      level: 'I’ll skip roles that are too junior or too senior.',
      work: 'Remote, office, or a bit of both? I’ll stick to it.',
      place: 'Pick a city, or skip it and I’ll look everywhere.',
      right: 'This decides which roles I can apply to for you.',
      /** #473: when they can start. */
      start: 'Employers ask this first. I’ll answer it on every form.',
      /** #473: the profile check. */
      profile: 'Does everything look right? You can refine it any time.',
      resume: 'Start with your résumé. I tailor it for every role.',
      resumeWorking: 'Reading your résumé…',
      resumeReady: 'Got it. That’s a strong start.',
      terms: 'Last step, {name}, then I start looking.',
    },
    name: {
      title: 'First, what should I call you?',
      line: 'Your name goes on the applications I prepare. You can change it later under You.',
      firstName: 'First name',
      lastName: 'Last name',
      countries: { US: 'United States', GB: 'United Kingdom', IN: 'India' },
    },
    roles: {
      title: 'Which job titles should I look for?',
      line: 'Add up to {max}. Type one, or pick from the list.',
    },
    resume: {
      title: 'Let’s begin with your résumé',
      line: 'Share your latest one. I’ll tailor it for every role.',
    },
    /** #473: the kind of roles: the level by experience, then the job titles. */
    kind: {
      title: 'What kind of roles are you looking for?',
      line: 'Pick the level your experience fits, then add up to {max} job titles.',
      level: 'Your level, by experience',
      /** #547: the same field while it shows the level read from the résumé. */
      levelRead: 'Your level, from your résumé',
      levelSaid: 'Level set to {level}, from your résumé. Change it if it’s not right.',
      anyLevel: 'Any level',
    },
    /** #473: the last screen while the résumé is still being read (or couldn't be). */
    pending: {
      title: 'We’re still reviewing your résumé',
      line: 'Your search can start now. Your profile fills in as soon as we’re done.',
      searching: 'I’ll start searching for',
      anyLevel: 'Any level',
      callYou: 'What should I call you?',
      note: 'You can review and edit everything from your résumé any time under You.',
      submit: 'Start my search',
    },
    /** #473: the last screen: what the résumé gave, as it goes into the profile. */
    profileCheck: {
      title: 'Review your profile',
      line: 'Drafted from your résumé.',
      note: 'These details are used to find matching roles and to complete your applications. Please review them carefully; you can update them at any time under You.',
      reading: 'Still reviewing your résumé…',
      edit: 'Edit',
      done: 'Done',
      missing: 'Not provided. You can add it now, or later under You.',
      you: 'Personal details',
      name: 'Name',
      email: 'Email',
      phone: 'Phone',
      location: 'Location',
      work: 'Professional summary',
      headline: 'Headline',
      years: 'Years of experience',
      skills: 'Skills',
      skillsHint: 'Skills, separated by commas',
      experience: 'Experience',
      education: 'Education',
      jobN: 'Job {n}',
      schoolN: 'Education {n}',
      jobTitle: 'Job title',
      company: 'Company',
      from: 'From',
      to: 'To',
      toHint: 'Leave empty if you work here now.',
      degree: 'Degree',
      school: 'School or university',
      year: 'Year',
      remove: 'Remove',
      addJob: 'Add a job',
      editJob: 'Edit {job}',
      untitled: 'New job',
      description: 'What you did there',
      add: 'Add',
      addSkill: 'Add a skill',
      skillPlaceholder: 'Choose from the list or type your own',
      removeSkill: 'Remove {skill}',
      addSchool: 'Add education',
      editLater: 'You can always edit these details under You.',
      now: 'present',
      submit: 'Confirm and start searching',
    },
    /** #473: how soon they can start (the applicant answers' notice period). */
    start: {
      title: 'When can you start?',
      line: 'Employers ask this on almost every application.',
      options: {
        '0': 'Immediately',
        '15': 'In 15 days',
        '30': 'In 30 days',
        '60': 'In 60 days or more',
      },
    },
    status: {
      title: 'How actively are you looking?',
      line: 'So your deputy knows how hard to push.',
      options: {
        active: 'Actively looking',
        open: 'Open to offers',
        exploring: 'Just exploring',
        student: 'Student or new grad',
        switching: 'Changing careers',
      },
    },
    level: {
      title: 'What level are you aiming for?',
      line: 'Roles above and below this are kept out.',
      options: {
        intern: 'Intern',
        junior: 'Junior',
        mid: 'Mid-level',
        senior: 'Senior',
        lead: 'Lead',
        principal: 'Principal',
        manager: 'Manager',
        director: 'Director',
      },
    },
    work: {
      title: 'How do you want to work?',
      line: 'Pick where and how.',
      setupLabel: 'Where',
      typeLabel: 'How',
      setup: { remote: 'Remote', hybrid: 'Hybrid', onsite: 'On-site' },
      types: {
        full_time: 'Full-time',
        part_time: 'Part-time',
        contract: 'Contract',
        internship: 'Internship',
      },
    },
    /** The page after the fifth question: what the deputy will look for, and the way to sign up. */
    account: {
      done: 'Final step',
      title: 'Your deputy is',
      titleAccent: 'ready to start.',
      line: 'Agree to the terms, and choose whether we email you tips.',
      /** #692: the tick's words (they tick it); the links are on their own line under it. */
      termsAgree: 'I agree to the Terms of Service and the Privacy Policy.',
      termsRead: 'Read the Terms of Service',
      privacyRead: 'Read the Privacy Policy',
      termsNeeded: 'Tick the box to agree to the terms before you continue.',
      news: 'Email me job-search tips and JobDeputy news. Optional, and you can stop any time.',
      submit: 'Start my search',
      /** Under the panda, one after another: what a reachable inbox brings. */
      inbox: [
        {
          from: 'A recruiter replied',
          tag: 'New',
          text: '“Loved your application. Free for a quick call this week?”',
        },
        {
          from: 'Interview invite',
          tag: 'Tue, 10:00',
          text: 'Video call with the hiring team, 45 minutes.',
        },
        {
          from: 'You’re shortlisted',
          tag: 'Next round',
          text: '“You’re one of our final 3. Can you meet the team?”',
        },
      ],
    },
    /** #408: after the place, whether they can work there (the profile's work authorization). */
    rights: {
      title: 'Can you work in {country}?',
      /** The countries as the title says them. */
      countriesIn: { US: 'the US', GB: 'the UK', IN: 'India' },
      line: 'Roles that can’t sponsor a visa are kept out when you need one.',
      options: {
        US: {
          citizen: 'US citizen',
          resident: 'Green card holder',
          visa: 'On a work visa (H-1B, OPT…)',
          sponsor: 'I’ll need sponsorship',
        },
        GB: {
          citizen: 'British or Irish citizen',
          resident: 'Settled status or ILR',
          visa: 'On a work visa (Skilled Worker…)',
          sponsor: 'I’ll need sponsorship',
        },
        IN: {
          citizen: 'Indian citizen',
          resident: 'OCI card holder',
          visa: 'On an employment visa',
          sponsor: 'I’ll need a work visa',
        },
      },
    },
    place: {
      title: 'Where in {country}, and for what pay?',
      /** The account's country as the title says it. */
      countriesIn: { US: 'the US', GB: 'the UK', IN: 'India' },
      line: 'Both are optional. Skip if you are not sure yet.',
      cityLabel: 'City (optional)',
      cityHint: {
        US: 'Search, e.g. Seattle',
        GB: 'Search, e.g. Manchester',
        IN: 'Search, e.g. Bengaluru',
      },
      /** Each country's tech hubs, for the city list; `also` holds other names it is found by. */
      hubs: {
        US: [
          { name: 'New York, NY' },
          { name: 'San Francisco, CA', also: ['SF', 'Bay Area'] },
          { name: 'San Jose, CA', also: ['Silicon Valley'] },
          { name: 'Seattle, WA' },
          { name: 'Austin, TX' },
          { name: 'Boston, MA' },
          { name: 'Los Angeles, CA', also: ['LA'] },
          { name: 'Chicago, IL' },
          { name: 'Denver, CO' },
          { name: 'Atlanta, GA' },
          { name: 'Washington, DC', also: ['DC'] },
          { name: 'Dallas, TX' },
          { name: 'Raleigh, NC', also: ['Research Triangle'] },
          { name: 'San Diego, CA' },
          { name: 'Miami, FL' },
        ],
        GB: [
          { name: 'London' },
          { name: 'Manchester' },
          { name: 'Edinburgh' },
          { name: 'Cambridge' },
          { name: 'Oxford' },
          { name: 'Bristol' },
          { name: 'Birmingham' },
          { name: 'Leeds' },
          { name: 'Glasgow' },
          { name: 'Belfast' },
          { name: 'Reading' },
          { name: 'Newcastle' },
        ],
        IN: [
          { name: 'Bengaluru', also: ['Bangalore'] },
          { name: 'Hyderabad' },
          { name: 'Pune' },
          { name: 'Chennai', also: ['Madras'] },
          { name: 'Mumbai', also: ['Bombay'] },
          { name: 'Delhi NCR', also: ['New Delhi'] },
          { name: 'Gurugram', also: ['Gurgaon'] },
          { name: 'Noida' },
          { name: 'Kolkata', also: ['Calcutta'] },
          { name: 'Ahmedabad' },
          { name: 'Kochi', also: ['Cochin'] },
          { name: 'Thiruvananthapuram', also: ['Trivandrum'] },
          { name: 'Coimbatore' },
          { name: 'Jaipur' },
          { name: 'Chandigarh' },
          { name: 'Indore' },
        ],
      },
      payLabel: 'Lowest yearly pay you would take',
      payAny: 'Any',
    },
    /** The chips' Change (flow-fields.tsx, also on the You page's questions). */
    read: {
      changeShort: 'Change',
      change: '{value}. Change {label}',
    },
  },
  auth: {
    /** Above the button, or under Sign out. */
    errors: {
      'sign-in-failed': 'Sign-in didn’t finish. Try again.',
      // #31: a first Google sign-in the sign-up check refused (or joined to an account).
      linked: 'Your Google sign-in is now part of your account. Sign in with Google once more.',
      unverified:
        'Google hasn’t verified this email address, so it can’t sign in here. Verify it with Google, or use your email and password.',
      'needs-password':
        'Your account with this email can’t use Google sign-in yet. Sign in with your email and password.',
      ambiguous: 'More than one account uses this email. Sign in with your email and password.',
      // #321: prod's closed private beta.
      'invite-only':
        'JobDeputy is in a private beta, and sign-up is by invitation only for now. Thanks for your interest.',
      offline: 'Can’t reach JobDeputy. Check your connection and try again.',
      'not-set-up': 'Sign-in isn’t available here yet.',
      unknown: 'Something went wrong. Try again.',
    },
  },
  /** The guided set-up after the first sign-in (#33): a welcome, three short steps, then the app. */
  setUp: {
    /** Beside the header's step bar on the welcome, before the steps begin. */
    progress: '3 short steps',
    /** Beside the step bar during the steps: where the person is. */
    step: 'Step {current} of {total}',
    eyebrow: 'Getting started',
    title: 'Hi, I’m your deputy.',
    intro: 'About two minutes, so I search the right places.',
    speech: 'Let’s get going.',
    status: 'Ready',
    accountTitle: 'Your account is ready.',
    signedInAs: 'Signed in as',
    homeRegion: 'Home Region',
    /** The Region every account lives in for now (US-only launch). */
    region: 'United States (US)',
    locked: 'Locked',
    regionNote: 'Your profile, searches, and files stay in this Region.',
    start: 'Let’s start',
    /** Step 1: who the person is, so the deputy can address them and fill in applications. */
    you: {
      eyebrow: 'You',
      title: 'First, what should I call you?',
      intro: 'Your name goes on the applications I prepare. You can change it later under You.',
      speech: 'Nice to meet you.',
      firstName: 'First name',
      lastName: 'Last name',
      city: 'City (optional)',
      cityHint: 'Where you are based, so I look for roles near you too.',
      country: 'Country',
    },
    /** Step 2: the job titles the deputy searches for (each saved as a target role). */
    roles: {
      eyebrow: 'Target roles',
      title: 'What roles should I look for?',
      intro: 'I search for these titles. Add up to {max}.',
      speech: 'I’ll search for these titles.',
      jobTitle: 'Job title',
      placeholder: 'e.g. Data engineer',
      hint: 'Press Enter to add it, or pick one below.',
      add: 'Add',
      chosen: 'Roles to look for',
      count: '{count} of {max} added',
      added: 'Added {title}. {count} of {max} roles.',
      /** Picked with a tap (the round 7 prototype's six). */
      picks: [
        'Software engineer',
        'Product engineer',
        'Engineering manager',
        'Backend engineer',
        'Platform engineer',
        'Site reliability engineer',
      ],
      /** Trial: the name of the set-up's own suggestion list under the field. */
      suggestionsLabel: 'Suggested job titles',
      /**
       * Offered as the person types, three at a time in this order: the most employers first, as
       * the job filter found them in the catalog's US IT jobs on 2026-12-22 (#436), with the US and
       * UK words for a job. Each found jobs at 10 employers or more. Not "Staff engineer" or
       * "Principal engineer": without a field, they match every engineer's job.
       */
      suggestions: [
        'Software engineer',
        'Senior software engineer',
        'Software developer',
        'Product manager',
        'Security engineer',
        'Platform engineer',
        'Data engineer',
        'Engineering manager',
        'AI engineer',
        'Infrastructure engineer',
        'Machine learning engineer',
        'Systems engineer',
        'Technical program manager',
        'Full-stack engineer',
        'Cloud engineer',
        'Product engineer',
        'Backend engineer',
        'Data scientist',
        'Product designer',
        'Engineering lead',
        'Site reliability engineer',
        'Network engineer',
        'Data analyst',
        'Forward deployed engineer',
        'Analytics engineer',
        'Frontend engineer',
        'Test engineer',
        'Embedded software engineer',
        'DevOps engineer',
        'Software engineer in test',
        'Solutions architect',
        'Technical product manager',
        'AI product manager',
        'Firmware engineer',
        'Applied AI engineer',
        'Android engineer',
        'Systems administrator',
        'Business analyst',
        'iOS engineer',
        'Application security engineer',
        'Security analyst',
        'Mobile engineer',
        'Cloud security engineer',
        'UX designer',
        'Test automation engineer',
        'Technical support engineer',
        'Robotics engineer',
        'QA engineer',
        'Cybersecurity engineer',
        'Technical project manager',
        'DevSecOps engineer',
        'IT support specialist',
        'Salesforce developer',
        'Solutions engineer',
        'Product owner',
        'Software architect',
      ],
      /**
       * #436: what people type for a title (lowercase, spaces for hyphens), and the title offered:
       * one the job filter matches widely. "Software development engineer" (SDE, common in India)
       * is offered as "Software engineer", which finds SDE jobs too; as a role of its own it finds
       * only jobs with "development" in the title.
       */
      shortForms: {
        swe: 'Software engineer',
        sde: 'Software engineer',
        'software development engineer': 'Software engineer',
        sdet: 'Software engineer in test',
        sre: 'Site reliability engineer',
        ml: 'Machine learning engineer',
        mle: 'Machine learning engineer',
        pm: 'Product manager',
        tpm: 'Technical program manager',
        em: 'Engineering manager',
        fde: 'Forward deployed engineer',
        sysadmin: 'Systems administrator',
        'system administrator': 'Systems administrator',
        'cyber security engineer': 'Cybersecurity engineer',
        fullstack: 'Full-stack engineer',
        'back end': 'Backend engineer',
        'front end': 'Frontend engineer',
      },
      empty: 'Type a job title first, or pick one below.',
      duplicate: '{title} is already on your list.',
      full: 'You can add up to {max} roles. Remove one to add another.',
      tooMany: 'Up to {max} roles fit, and {count} are chosen. Remove {extra} to continue.',
      none: 'Add at least one role, or pick a suggestion.',
      invalid: 'Check this title.',
      /** The API refused a title this page let through (its rules are newer). */
      refused: '“{title}” can’t be saved as it is. Change it or remove it.',
      changedElsewhere:
        'Your roles changed somewhere else. They show here now: check them, then continue.',
      loading: 'Loading your roles',
      loadFailed: 'Your roles didn’t load. Check your connection, then try again.',
      retry: 'Try again',
    },
    /** Step 3: the résumé the deputy reads (optional; uploaded, then checked by the server). */
    resume: {
      eyebrow: 'Your résumé',
      title: 'Add your résumé.',
      intro: 'I read it to judge fit and draft tailored versions. You can skip this for now.',
      speech: 'I check every file first.',
      /** #473: Continue pressed on the set-up with no résumé in. */
      required: 'Add your résumé to continue.',
      /** While the file is sent and checked: the deputy's line and status pill. */
      workingSpeech: 'I check it before reading.',
      workingStatus: 'Checking your file',
      readySpeech: 'I’ll tailor from this one.',
      dropTitle: 'Drop your résumé here',
      dropMeta: 'PDF or DOCX, up to 5 MB.',
      choose: 'Choose a file',
      /** The list holding the one résumé. */
      listName: 'Your résumé',
      /** The upload's progress bar (read out at each quarter: "Uploading résumé, 50%"). */
      uploading: 'Uploading résumé',
      /** Where the file is in its three stages, under its name. */
      stage: '{stage} · step {current} of 3',
      stages: {
        uploading: 'Uploading',
        checking: 'Checking it for malware',
        reading: 'Reading the text',
      },
      /** Under a ready file's name: "PDF · 180 KB". */
      readyLine: '{format} · {size}',
      ready: 'Ready',
      /** Under the name of a file the server couldn't use (the reason is said below the list). */
      notUsed: 'Couldn’t be used',
      /** Under the name of a file whose upload started elsewhere: being checked, or never sent. */
      notReady: 'Not ready yet',
      cancel: 'Cancel',
      remove: 'Remove',
      removing: 'Removing…',
      /** What the status line says as things happen. */
      said: {
        uploading: 'Uploading {name}.',
        checking: '{name} is uploaded. Checking it for malware.',
        reading: 'Checking done. Reading the text of {name}.',
        ready: '{name} is ready.',
        cancelled: 'Upload of {name} cancelled.',
        removed: '{name} removed.',
      },
      /** Why a file can't be used, before it is sent. */
      wrongType: '{name} isn’t a PDF or DOCX file. Choose a PDF or DOCX file under 5 MB.',
      empty: '{name} is empty. Choose a PDF or DOCX file under 5 MB.',
      tooLarge: '{name} is larger than 5 MB. Choose a smaller PDF or DOCX file.',
      badName: 'Rename {name} to a plain file name (5 to 200 characters, no slashes or quotes).',
      /** The server couldn't use it and gave no reason. */
      unusable: 'This file couldn’t be used. Remove it, then choose another.',
      /** At the API's limit (unfinished uploads count until the server clears them, within a day). */
      full: 'You’ve reached the limit of {max} résumés. Unfinished uploads count until they clear, within a day.',
      uploadFailed: 'The upload didn’t finish. Check your connection, then try again.',
      uploadRefused: 'The upload was refused. Try again.',
      removeFailed: 'That didn’t remove. Check your connection, then try again.',
      loading: 'Loading your résumé',
      loadFailed: 'Your résumé didn’t load. Check your connection, then try again.',
      retry: 'Try again',
      skip: 'Skip for now',
    },
    continue: 'Continue',
    saving: 'Saving…',
    back: 'Back',
    /** What is wrong with a field, or with saving. */
    errors: {
      firstNameMissing: 'Enter your first name.',
      lastNameMissing: 'Enter your last name.',
      firstNameInvalid: 'Check your first name.',
      lastNameInvalid: 'Check your last name.',
      cityInvalid: 'Check the city.',
      tooLong: 'Use at most {max} characters.',
      saveFailed: 'That didn’t save. Check your connection, then try again.',
      tryLater: 'That didn’t save. Try again in a moment.',
      /** Refused as out of date: something this step doesn't show was saved meanwhile. */
      savedMeanwhile:
        'Something else in your profile was saved meanwhile. Press Continue to save this too.',
      /** A save's answer was lost, and what is saved can't be read either. */
      unknownOutcome: 'We couldn’t tell whether that saved. Check your connection, then try again.',
      unknownOutcomeLater: 'We couldn’t tell whether that saved. Try again in a moment.',
      tooMany: 'Too many saves for now. Try again in {wait}.',
      /** The wait in tooMany, by count. */
      units: {
        seconds: { one: '{count} second', other: '{count} seconds' },
        minutes: { one: '{count} minute', other: '{count} minutes' },
      },
      changedElsewhere:
        'Your profile changed somewhere else. It shows here now: check it, then continue.',
      /** Something saved that this step doesn't show no longer fits the rules. */
      cannotSave:
        'Part of your saved profile no longer fits the rules, so this can’t be saved yet.',
      accountClosed: 'This account can’t be changed any more. Sign out to continue.',
      signedOut: 'Your session has ended. Sign in again to continue.',
    },
  },
  /** Loading the signed-in person's profile, and failing to. */
  profile: {
    loading: 'Opening your search desk',
    failed: 'Your search desk didn’t open.',
    failedReason:
      'Check your connection, then try again. If it still won’t open, sign out and back in.',
    retry: 'Try again',
  },
  /** The signed-in app's menu (#853: beside the page; on phones, a bar at the bottom). */
  nav: {
    label: 'Primary',
    /** Phones: the button that opens the menu, and the drawer's title. */
    open: 'Menu',
    menuTitle: 'Menu',
    /** The sidebar's foot: who is signed in. */
    signedInAs: 'Signed in as',
    /** #855: where the app opens. */
    dashboard: 'Dashboard',
    /** #1219: close the side menu to its icons, and open it again. */
    closeSide: 'Close sidebar',
    openSide: 'Open sidebar',
    jobs: 'Jobs',
    applications: 'Applications',
    /** Apart from the places: in the account menu (#1216). */
    settings: 'Settings',
    /** The browser tab's title on a page: "Profile · JobDeputy". */
    pageTitle: '{page} · JobDeputy',
  },
  /** Jobs' tabs (#52): each is a page of its own. */
  jobsTabs: {
    matches: 'Jobs for you',
    search: 'Find jobs',
  },
  /** You's tabs (#853): each is a page of its own. */
  youTabs: {
    profile: 'Profile',
    resumes: 'Résumés',
  },
  /**
   * #853: Settings. Each row's title is also its page's name, in the browser's tab and wherever
   * the site says where to go ("Settings, then AI assistants").
   */
  settingsPage: {
    title: 'Settings',
    intro: 'Your AI assistants, your own AI key, and your account.',
    assistants: {
      title: 'AI assistants',
      line: 'Use JobDeputy from Claude and other AI apps.',
    },
    aiKey: {
      title: 'Your own AI key',
      line: 'Optional. JobDeputy’s own AI works without one.',
    },
    /** #324: admins only. */
    admin: { title: 'Admin', line: 'Private beta invites.' },
    account: {
      title: 'Account',
      signedInAs: 'Signed in as {email}',
      /** Opens Delete account, at the end of the Profile page. */
      delete: 'Delete your account',
    },
    /** #1211: the links the app's footer held, at the end of Settings. */
    helpAndLegal: {
      title: 'Help and legal',
      line: 'Answers, a way to write to us, and the policies you agreed to.',
      help: 'Help',
      contact: 'Contact us',
      privacy: 'Privacy policy',
      terms: 'Terms of Service',
    },
  },
  /**
   * #857 (0036): the in-app chat, only on sites that have it (not prod). The deputy speaks. Each
   * reason there is no answer is the web's own words for the endpoint's `code` (docs/flows/chat.md).
   */
  chat: {
    /** The phone bar's: "Ask", then "deputy" (hidden on the narrowest phones, still read out). */
    openShort: 'Ask',
    openRest: 'deputy',
    title: 'Ask deputy',
    /** The page's title before the first message; `welcomeNoName` for a profile with no name. */
    welcome: 'What can I help you with, {name}?',
    welcomeNoName: 'What can I help you with?',
    clear: 'New chat',
    cleared: 'New chat started.',
    loading: 'Loading your chat',
    loadFailed: 'Your chat didn’t load.',
    retry: 'Try again',
    /** The ready asks: links to the app's own pages, with no AI. */
    asks: {
      label: 'Go straight to it',
      apply: 'What should I apply to today?',
      waiting: 'What is waiting on me?',
      tailor: 'Tailor my résumé',
    },
    /** Questions to start with, asked in the chat. */
    starters: {
      label: 'Try asking',
      questions: [
        'What should I apply to today?',
        'What is waiting on me?',
        'What is missing from my profile?',
        'Change what I’m looking for',
      ],
    },
    /**
     * No key: what one is, and the guide to getting one. The providers are named only in the guide:
     * a key works only if it is from one of them, and the person must know who gets their messages.
     */
    noKey: {
      title: 'Add your AI key to use your deputy',
      line: 'An AI key is a private code that lets your deputy think and answer you. You set it up once, and it stays yours.',
      guide: 'Show me how to get a key',
      action: 'I already have a key',
    },
    guide: {
      back: 'Back',
      title: 'How to get your AI key',
      line: 'Choose the AI service you want. Either one works.',
      services: 'AI service',
      makes: { openai: 'Makes ChatGPT', anthropic: 'Makes Claude' },
      steps: {
        signIn: { title: 'Sign in, or create an account', action: 'Open the key page' },
        create: {
          openai: {
            title: 'Create a new secret key',
            line: 'Name it “JobDeputy” so you know it later.',
          },
          anthropic: {
            title: 'Choose Create key',
            line: 'If it first offers other ways to connect, choose Somewhere else. Name it “JobDeputy”.',
          },
        },
        copy: {
          title: 'Copy the key straight away',
          line: 'It is shown in full only once. If you lose it, just make a new one.',
        },
        paste: {
          title: 'Paste it into JobDeputy',
          line: 'We store it encrypted and check that it works.',
        },
        choose: {
          title: 'Choose it as your AI model',
          line: 'On the same page, under “Your AI model”. Then come back here and ask. Your searches and résumés use it from then on too.',
        },
      },
      cost: {
        title: 'What it costs:',
        line: 'the AI service bills you for what you use, separately from a monthly ChatGPT or Claude plan. You may need to add credit there first.',
      },
      private: {
        title: 'Keep it private:',
        line: 'treat it like a password. You can remove it from JobDeputy at any time.',
      },
      action: 'I have my key: add it',
    },
    /** A key is saved, but the free model (or no AI) is chosen. */
    notChosen: {
      line: 'To chat, choose your own key as your AI model.',
      action: 'Choose your key',
    },
    checking: {
      line: 'Your {provider} key is being checked. You can chat as soon as it’s ready.',
      action: 'See your key',
    },
    stalled: { line: 'The check of your {provider} key didn’t finish.', action: 'Check your key' },
    invalid: { line: 'Your {provider} key doesn’t work. {reason}', action: 'Fix your key' },
    agreement: {
      title: 'One thing before we chat',
      required: 'Tick this to chat: what you write goes to {provider}.',
      agree: 'Start chatting',
      saving: 'Saving',
      agreed: 'You can chat now.',
    },
    /** The box, and the conversation. */
    message: 'Your message',
    placeholder: 'Ask about your job search',
    /** Under the box, always: who gets what is written, and what to expect of the answers. */
    note: 'Goes to {provider}, on your own key. Your deputy can make mistakes, and always asks before changing anything.',
    copyAnswer: 'Copy this answer',
    copied: 'Copied.',
    copyFailed: 'That didn’t copy. Select the text instead.',
    left: { one: '{count} character left', other: '{count} characters left' },
    longest: 'That’s the longest a message can be: {max} characters.',
    send: 'Send',
    stop: 'Stop',
    conversation: 'Conversation',
    you: 'You',
    deputy: 'Your deputy',
    answering: 'Looking into it…',
    stopped: 'You stopped this answer.',
    incomplete: 'This answer isn’t complete.',
    notices: {
      older_dropped:
        'This conversation is long, so I no longer read its oldest messages. Start a new one for a new topic.',
      partial: 'I had to stop early, so this answer may not be complete.',
      cut_short: 'This answer was cut short: it reached the longest one your model may give.',
    },
    /**
     * A change the model suggests, on a card: what it says is the app's, from checked fields. The
     * values are in the words the pages use (stages, target roles, search settings).
     */
    card: {
      titles: {
        stage: 'Change the stage of {title} at {company}?',
        roles: 'Change your target roles?',
        search: 'Change your search settings?',
      },
      stage: 'Stage',
      /** A job in Jobs for you: the stage before Applied. */
      notApplied: 'Not applied',
      before: 'Now',
      after: 'After',
      /** Back to Jobs for you: what the job recorded about applying goes. */
      undone: 'This also clears the day you applied, what you sent, your follow-up and any note.',
      /** Titles left out of the new list. */
      removed: 'Removed, with anything else saved for them: {titles}.',
      confirm: 'Make this change',
      making: 'Saving…',
      dismiss: 'Not now',
      done: 'Done.',
      dismissed: 'Not changed.',
      changed: 'This changed after I suggested it, so I left it as it is. Ask me again.',
      see: {
        applications: 'See your applications',
        matches: 'See Jobs for you',
        profile: 'See your profile',
      },
      /** Read out after an answer that has cards. */
      waiting: {
        one: '{count} change is waiting for you to choose.',
        other: '{count} changes are waiting for you to choose.',
      },
    },
    /** A job's address in an answer that has no words of its own. */
    openJob: 'Open this job',
    toKey: 'Go to Your own AI key',
    signIn: 'Sign in again',
    signInFailed: 'That didn’t open the sign-in page. Try again.',
    problems: {
      'chat-needs-own-key': 'The chat works with your own AI key. Add one, and choose it.',
      'chat-key-checking': 'Your key is still being checked. Try again in a minute.',
      'chat-key-invalid': 'Your key doesn’t work. Check it or replace it.',
      'chat-needs-agreement': 'You haven’t agreed to the chat using this key yet.',
      'chat-minute-limit': 'That was a lot of messages in a minute. Try again in {wait}.',
      'chat-minute-limit-now': 'That was a lot of messages in a minute. You can try again now.',
      'chat-daily-limit': 'You’ve sent today’s messages. You can send more from {time}.',
      'cost-paused':
        'JobDeputy has paused the chat for a while to keep costs down. Everything you saved is still here. Try again later.',
      'chat-key-rejected': 'Your AI provider rejected your key. Check it or replace it.',
      'chat-model-not-found':
        'Your key can’t use the model you chose: the key has no access to it, its name is wrong, or the provider has retired it. Change the model.',
      'chat-no-credit':
        'Your key has no credit or quota left with your AI provider. Add some there, then try again.',
      'chat-model-refused': 'Your AI provider refused this for your model. Try another model.',
      'chat-no-tool-use':
        'Your model can’t look things up in JobDeputy, which the chat needs. Choose another model.',
      'chat-too-long':
        'This conversation is longer than your model can read. Start a new one, or ask something shorter.',
      'chat-busy': 'Your AI provider is busy. Try again in a minute.',
      'chat-unavailable': 'Your AI provider stopped responding. Try again in a moment.',
      'chat-failed': 'Something went wrong on our side. Try again.',
      'account-deleted': 'This account is closed, so the chat is too.',
      'signed-out': 'Your session has ended. Sign in again to go on.',
      invalid: 'That message couldn’t be sent. Make it shorter, or start a new conversation.',
      offline: 'JobDeputy can’t be reached. Check your connection, then try again.',
      'cut-off': 'The answer was cut off. Try again.',
      empty: 'Your model gave no answer. Try again, or ask it another way.',
      unknown: 'That didn’t work. Try again in a moment.',
    },
  },
  /** The jobs area's one table (#52), on every tab. */
  jobsTable: {
    /** Read out when a column is sorted. */
    sorted: {
      ascending: 'Sorted by {column}, ascending.',
      descending: 'Sorted by {column}, descending.',
    },
    /** #121: a phone row's mark that it opens (not read out: the title says so). */
    chevron: '›',
    /** #121: between the parts of a phone row's line (not read out). */
    separator: '·',
  },
  /** The Find jobs tab (#52, #851, at /search): one box, and the runs so far. */
  searchPage: {
    /** The search hero: the title's two lines (the second in the rainbow), and its chips. */
    hero: {
      title: 'Find jobs at a company.',
      lines: ['Find jobs', 'at a company.'],
      chips: ['Careers pages', 'GitHub lists', 'Top 3 per company'],
    },
    /** The deputy over Find jobs: his line and his pill, for each moment. */
    deputy: {
      idle: ['Give me a link.', 'Ready'],
      done: ['Found some that fit.', 'Done'],
      empty: ['Nothing that fits there.', 'Done'],
      failed: ['I couldn’t read that one.', 'Stuck'],
    },
    /** The live log's steps while he reads: done ones ticked, the current one spinning. */
    log: {
      label: 'What your deputy is doing',
      waiting: 'Waiting for a free reader',
      reading: 'Reading {host}',
      readingList: 'Reading the list {host}',
      companies: 'Reading the companies that fit you',
      scoring: 'Scoring each job against your roles',
      matches: 'Keeping the best 3 at each company',
    },
    /** The result card's numbers. */
    stats: {
      read: { one: 'job read', other: 'jobs read' },
      kept: { one: 'kept for you', other: 'kept for you' },
      companies: { one: 'company', other: 'companies' },
    },
    bringToggle: 'Found a job elsewhere? Bring it',
    /** The header's secondary action: opens Add a job you found in a sheet. */
    bringButton: 'Add a job you found',
    /**
     * #851: the one box: a careers page, a job link, a job's text or a role. It is told apart by
     * plain rules, and the page says what it will do before anything is sent.
     */
    box: {
      label: 'Paste a careers page, a job link or a job’s text, or type a role',
      /** Under the empty box. */
      hint: 'Your deputy reads public pages only, not LinkedIn. For a job there, paste its text.',
      /** What will happen, in one line, by what was recognised. */
      will: {
        page: 'Looks like a careers page or a job link: your deputy will read it and keep the 3 roles that fit you best at each company.',
        list: 'Looks like a GitHub list: your deputy will read the 20 companies that fit you best and keep the 3 best roles at each.',
        job: 'Looks like a job’s text: your deputy will keep this one job for you. It counts as one of today’s searches.',
        /** A job's title alone, or with its link. */
        jobNoText:
          'One job: paste its text below, and your deputy will keep it for you. It counts as one of today’s searches.',
        /** A LinkedIn link. */
        unreadable:
          'Your deputy can’t read this link: it reads public pages only, not LinkedIn. Paste the job’s text below, and it keeps the job with your link. It counts as one of today’s searches.',
        role: 'Looks like a role: your deputy will search the open jobs it already holds.',
      },
      /** It can't tell: the person says which, or gives less. */
      unclear: {
        links: 'That’s more than one link. Paste one at a time.',
        unsure:
          'Your deputy can’t tell what this is. Say which below, or paste one link or a whole job posting.',
      },
      /** The switch: "This is: a careers page / a job's text / a role". */
      kinds: {
        label: 'This is:',
        page: 'a careers page',
        job: 'a job’s text',
        role: 'a role',
      },
      errors: { empty: 'Paste a link or a job’s text, or type a role.' },
    },
    /** #875: a role typed in the box: the open jobs JobDeputy holds, searched by those words. */
    role: {
      submit: 'Show open jobs',
      searching: 'Searching the open jobs…',
      count: {
        one: '{count} open job for “{words}”',
        other: '{count} open jobs for “{words}”',
      },
      none: 'No open jobs for “{words}” right now. Try other words, or paste a company’s careers page.',
      /** Some of the jobs held couldn't be read. */
      partial: 'Some jobs couldn’t be read just now, so there may be more.',
      /** #919: the words typed found nothing, and these, with the spelling put right, did. */
      corrected: 'Showing jobs for “{corrected}”. You typed “{words}”.',
      /** #890: what was read out of the words typed; {list}: "Remote · Junior · Seattle". */
      understood: 'Read as: {list}',
      /** Jobs whose text or employer's record says so, by the API's name for the filter. */
      sponsorNames: { sponsors: 'Sponsors visas' } as Record<string, string>,
      /** #919: the saved target roles searched for, when the words typed name no kind of work. */
      roles: 'Searched for your target roles: {list}.',
      moreRoles: '{list} and {count} more',
      /** What else the person saved that the search used; {list}: "Remote, United States, senior". */
      filters: {
        line: 'Using your saved filters: {list}.',
        change: 'Change them',
        pay: 'pay from {amount} {currency} {period}',
        without: 'without “{word}”',
        morePlaces: { one: '{count} more place', other: '{count} more places' },
        moreWords: { one: '{count} more word left out', other: '{count} more words left out' },
        /** #1036: companies left out, how recently a job was posted, and only stated pay. */
        companies: { one: 'leaving out {count} company', other: 'leaving out {count} companies' },
        postedWithin: {
          day: 'posted in the last day',
          three_days: 'posted in the last 3 days',
          week: 'posted in the last week',
          month: 'posted in the last month',
        } as Record<string, string>,
        payStated: 'only jobs that state pay',
      },
      /** #1036: how many jobs only one filter left out; {list}: "4 from companies you leave out". */
      leftOut: {
        line: 'Left out: {list}.',
        excludeCompanies: {
          one: '{count} from a company you leave out',
          other: '{count} from companies you leave out',
        },
        excludeWords: {
          one: '{count} with a word you leave out',
          other: '{count} with words you leave out',
        },
        postedWithin: { one: '{count} posted earlier', other: '{count} posted earlier' },
        payStatedOnly: { one: '{count} with no stated pay', other: '{count} with no stated pay' },
        minPay: {
          one: '{count} that pays less than you want',
          other: '{count} that pay less than you want',
        },
      },
      more: 'More',
      moreLabel: 'More open jobs',
      loadingMore: 'Loading more…',
      moreFailed: 'More jobs didn’t load. Press More to try again.',
      shown: '{count} of {total} shown',
      reading: 'Your deputy is reading {title}. It lands in Jobs for you in a moment.',
      errors: {
        /** Searches by words are limited a minute and a day (429). */
        tooMany: 'Too many searches for now. Try again in {wait}.',
        daily: 'You’ve reached today’s limit for searching by role. It resets tomorrow.',
        words:
          'Those words can’t be searched. Type a role in a few words, such as “data engineer”.',
      },
    },
    /**
     * #385: add a job the deputy can't read (LinkedIn, a recruiter's email): its text, pasted.
     * It counts as one of the day's searches.
     */
    bring: {
      titleLabel: 'Job title',
      companyLabel: 'Company',
      locationLabel: 'Location (optional)',
      linkLabel: 'Link to the job (optional)',
      linkHint: 'Any link, LinkedIn too. Your deputy never opens it; it keeps it for you.',
      descriptionLabel: 'The job’s text',
      descriptionHint: 'Paste the whole posting: what the job is and what it asks for.',
      submit: 'Add the job',
      sending: 'Adding the job…',
      saving: 'Your deputy is saving the job…',
      saved: 'Saved “{title}”. It’s in Jobs for you.',
      open: 'Open the job',
      failed: 'The job wasn’t saved. Try again.',
      errors: {
        title: 'Add the job’s title.',
        company: 'Add the company’s name.',
        description: 'Paste the job’s text (at least a sentence).',
        location: 'Shorten the location.',
        link: 'This isn’t a web link. Leave it empty, or paste the job’s address.',
        /** The same job is still being saved with the text sent before. */
        beingSaved:
          'This job is still being saved with what you sent before. Try again in a minute.',
      },
    },
    /**
     * #498: job sites JobDeputy may not read, searched on the site itself with the person's own
     * filters (the maintainer's words, 2026-12-12).
     */
    bridges: {
      title: 'More places to look',
      line: 'JobDeputy doesn’t read these sites. Each opens its own job search, with your filters where the site takes them. JobDeputy doesn’t see what you find there.',
      /** A site's link: "Search on Amazon". */
      link: 'Search on {site}',
      /** Under the link: where it goes. */
      hint: 'Opens {host} in a new tab',
      /**
       * #498 part 2: employers' own Workday career sites, from the person's own jobs (the
       * maintainer's words, 2026-12-12). Each link: "Search jobs at NVIDIA".
       */
      employers: {
        title: 'Employers you’ve saved or applied to',
        /** #580: companies on the person's latest GitHub list whose sites can't be read yet. */
        listed: 'Employers on your GitHub list',
        link: 'Search jobs at {company}',
      },
      /**
       * #634, #653: large employers' own career sites, for a person who searches in the US;
       * #558: in the UK, its own (GB); #559: in India, its own (IN).
       */
      large: {
        title: {
          US: 'Large US employers',
          GB: 'Large UK employers',
          IN: 'Large employers in India',
        },
        more: 'More employers',
        loadingMore: 'Loading more employers',
        moreFailed: 'More employers didn’t load. Press More employers to try again.',
      },
    },
    title: 'Find your next job.',
    intro: 'Give your deputy what you have. It works out what to do with it.',
    runs: {
      title: 'Earlier searches',
      loading: 'Loading earlier searches',
      loadFailed: 'Earlier searches didn’t load.',
      retry: 'Try again',
      emptyTitle: 'No searches yet',
      emptyLine: 'Each link you give your deputy shows here, with how it went.',
      more: 'More searches',
      moreFailed: 'More searches didn’t load. Press More searches to try again.',
      loadingMore: 'Loading more…',
      columns: {
        link: 'Link',
        started: 'Started',
        status: 'Status',
        companies: 'Companies',
        jobs: 'Jobs found',
      },
      /** Under a run's name: what was given. */
      kind: { page: 'Careers page', list: 'GitHub list', brought: 'Job you added' },
      /** #385: a job the person brought (its title stays in the job, not the run). */
      broughtName: 'A job you added',
      states: {
        waiting: 'Waiting',
        reading: 'Reading',
        scoring: 'Scoring',
        stalled: 'Stalled',
        failed: 'Failed',
        done: 'Done',
      },
      /** A count not known: a run at work, stalled, or failed. */
      none: 'Not known',
    },
  },
  /**
   * #855: the Dashboard, where the app opens: the deputy's briefing, in fixed sentences (no AI call), then
   * what needs the person, new jobs that fit, and what waits.
   */
  dashboard: {
    /** #1241: a profile detail still missing, as a To-do item (opens its form on Profile). */
    profile: {
      where: 'Your profile',
      required: 'Needed to apply',
      optional: 'Finds better jobs',
      action: 'Add it',
      more: '{count} more details you can add.',
      open: 'Open your Profile',
      /** The walk's fix: what the profile misses, as one row of the To-do, not one row each. */
      title: 'Finish your profile',
      needed: { one: '1 detail needed to apply', other: '{count} details needed to apply' },
      helps: { one: '1 more finds better jobs', other: '{count} more find better jobs' },
      /** The details forms need, by name: "Phone number, Where you can work". */
      missing: 'Missing: {names}',
      finish: 'Finish it',
      status: {
        one: 'Your profile needs one detail before your deputy can do its best.',
        other: 'Your profile needs {count} details before your deputy can do its best.',
      },
    },
    /** #1219: the dashboard's overview, above the lists: the person's own numbers only. */
    overview: {
      /** A number card's name for screen readers. */
      open: '{count} {label}: see them',
      stats: {
        total: 'Applications',
        awaiting: 'Awaiting a reply',
        interviewing: 'Interviewing',
        offer: 'Offers',
        closed: 'Closed',
        /** On phones, where the five share one line: the same, shorter (each full name read out). */
        short: {
          total: 'All',
          awaiting: 'Waiting',
          interviewing: 'Interview',
          offer: 'Offers',
          closed: 'Closed',
        },
        /** Under Applications: sent since Monday. */
        thisWeek: '+{count} this week',
        none: 'None this week',
      },
      insight: {
        up: 'You sent {percent}% more applications this week than last week.',
        down: 'You sent {percent}% fewer applications this week than last week.',
        same: 'You sent as many applications this week as last week.',
        noLast: 'You sent {count} this week. Last week there were none to compare with.',
        quiet: 'No applications sent this week or last. Your deputy keeps finding jobs that fit.',
      },
      welcome: 'Welcome back, {name}.',
      /** By the time of day, once the account isn't new. */
      greeting: {
        morning: 'Good morning, {name}.',
        afternoon: 'Good afternoon, {name}.',
        evening: 'Good evening, {name}.',
        morningUnnamed: 'Good morning.',
        afternoonUnnamed: 'Good afternoon.',
        eveningUnnamed: 'Good evening.',
      },
      /**
       * The panda's note beside the greeting: the most pleasing true thing first, from the person's
       * own data only (never made up). One of these, by priority.
       */
      thought: {
        label: 'Your deputy says',
        offer: '{company} made you an offer. Congratulations!',
        offers: '{count} offers are waiting for your reply. Well done!',
        found: 'I found {count} new jobs that fit you. Take a look when you have your coffee.',
        foundOne: 'I found a new job that fits you. Take a look when you have your coffee.',
        interviewing: 'You have {count} interviews going. You’ve got this.',
        interviewingOne: 'You have an interview going at {company}. You’ve got this.',
        followUps: '{count} follow-ups are due today. I put them first on your list.',
        followUpOne: 'One follow-up is due today. I put it first on your list.',
        profile: 'Add {detail} and I can fill in applications for you.',
        sent: {
          one: 'You’ve sent your first application. I’m keeping an eye on it.',
          other: 'You’ve sent {count} applications so far. I’m keeping an eye on every one.',
        },
        quiet: 'All quiet for now. I’ll keep looking while you get on with your day.',
      },
      welcomeUnnamed: 'Welcome back.',
      /** A new account (made in the last day): a first welcome, not a "back". */
      welcomeNew: 'Welcome, {name}.',
      welcomeNewUnnamed: 'Welcome to JobDeputy.',
      /** #1224: what needs the person: due now, and dated later. */
      todo: {
        title: 'To-do',
        today: 'Today',
        upcoming: 'Upcoming',
        emptyToday: 'Nothing needs you right now. Your deputy adds anything that does.',
        emptyUpcoming: 'No follow-ups planned yet.',
      },
      /** #1215: what the person should know: from their own data, or from JobDeputy. */
      notices: {
        title: 'What’s new',
        empty: 'Nothing new.',
        forYou: 'For you',
        fromJobDeputy: 'JobDeputy',
        matches: {
          one: '1 new job fits your profile',
          other: '{count} new jobs fit your profile',
        },
        resume: 'Your résumé for {company} is ready to review',
        offer: '{company} made you an offer',
        stalled: {
          one: '1 application has had no reply for 3 weeks',
          other: '{count} applications have had no reply for 3 weeks',
        },
      },
      found: { title: 'New jobs that fit' },
      activity: {
        title: 'Recent activity',
        empty: 'Nothing yet. Changes to your applications show here.',
        stages: {
          applied: 'You applied to {company}',
          interviewing: 'Interviewing at {company}',
          offer: 'Offer from {company}',
          rejected: '{company} isn’t moving on',
          withdrawn: 'You withdrew from {company}',
        },
      },
    },
    greetings: { morning: 'Good morning', afternoon: 'Good afternoon', evening: 'Good evening' },
    /** The page's title: the greeting, with the person's first name when it is known. */
    named: '{greeting}, {name}.',
    unnamed: '{greeting}.',
    checking: 'Checking what needs you…',
    /** The sentences, the most urgent first; three at most, and only the ones that are true. */
    sentences: {
      due: {
        one: '1 application needs you: follow up with {company} today.',
        other: '{count} applications need you: follow up today.',
      },
      review: {
        one: 'A résumé is ready for you to review.',
        other: '{count} résumés are ready for you to review.',
      },
      apply: {
        one: 'You’re ready to apply for 1 job.',
        other: 'You’re ready to apply for {count} jobs.',
      },
      found: {
        one: 'I found 1 job that fits you.',
        other: 'I found {count} jobs that fit you.',
      },
      waiting: {
        one: '1 application is waiting on the employer.',
        other: '{count} applications are waiting on the employer.',
      },
      /** The same, when one of them is an offer: that one waits for the person. */
      inProgress: {
        one: '1 application is in progress.',
        other: '{count} applications are in progress.',
      },
    },
    nothing: 'Nothing needs you today.',
    /** Part of the page failed: what is said above it may not be all. */
    partly: 'Part of this page didn’t load, so there may be more.',
    toSearch: 'Find jobs',
    retry: 'Try again',
    loading: 'Loading what is new for you',
    review: {
      title: 'For you to review',
      /** What each item is, after its company. */
      due: 'Applied {date}',
      resume: 'Résumé ready to review',
      draft: '{name} drafted your résumé',
      ready: 'Ready to apply',
      /** Its one button: it opens the job, where the step is taken. */
      reviewResume: 'Review your résumé',
      reviewDraft: 'Review the draft',
      apply: 'Apply',
      seeDue: 'See all applications',
      failed: 'What is ready for you to review didn’t load.',
    },
    found: {
      title: 'New jobs that fit',
      /** Kept or posted in the last 7 days. */
      fresh: 'New',
      jobsFailed: 'Your jobs didn’t load.',
      openFailed: 'Open jobs that fit didn’t load.',
      seeAll: 'See all in Jobs for you',
    },
    waiting: {
      title: 'Waiting',
      /** A next step that is not a day to follow up on: in interviews, or an offer. */
      open: 'Open application',
      /** A résumé being made: nothing to do yet. */
      tailoring: 'Getting your résumé for {company} ready…',
      failed: 'Your applications didn’t load.',
      seeAll: 'See all applications',
    },
    /**
     * #1025: how many open jobs the saved search finds. {jobs}: the number, "1,240". "Match" and
     * "name", never "fit" or "require": nothing here was scored for the person.
     */
    openJobs: {
      title: 'What’s out there',
      /** {countries}: "the US and the UK". */
      total: {
        one: '1 open job matches your search in {countries}.',
        other: '{jobs} open jobs match your search in {countries}.',
      },
      /** The same, when some jobs couldn't be read. */
      atLeast: {
        one: 'At least 1 open job matches your search in {countries}.',
        other: 'At least {jobs} open jobs match your search in {countries}.',
      },
      /** Added to JobDeputy, not posted: many postings give no day. */
      added: { one: '1 added this week.', other: '{jobs} added this week.' },
      skills: 'Skills they name most',
      /** Many postings name none, so the numbers under it are of these only. */
      naming: {
        one: 'Counted in the 1 job that names any skill.',
        other: 'Counted in the {jobs} jobs that name any skill.',
      },
      jobs: { one: '1 job', other: '{jobs} jobs' },
      notYet: 'Not in your profile yet',
      countedOn: 'Counted {date}.',
    },
    /** Under a list cut at its most: how much of it shows. */
    shown: 'Showing {shown} of {count}.',
    shownDue: 'Showing {shown} of {count} to follow up on.',
    shownJobs: 'Showing {shown} of {count} jobs.',
    shownReview: 'Showing {shown} of {count} résumés to review.',
  },
  /** The Jobs for you tab (#52, at /matches): the best jobs at each company. */
  matchesPage: {
    title: 'The best jobs at each company.',
    intro: 'The 3 roles that fit you best at each company your deputy has read.',
    /**
     * #548: on an empty Jobs for you (right after the set-up): what the deputy looks for, from the
     * set-up's answers. The job titles are edited here; the level and country on the set-up's
     * screens and on the Profile page.
     */
    lookingFor: {
      level: 'Level',
      anyLevel: 'Any level',
      country: 'Country',
      /** The app walk: one line, changed in one place (Profile), instead of a card of its own. */
      lineName: 'What your deputy looks for',
      noTitles: 'No job titles yet',
      change: 'Change in Profile',
      loading: 'Loading what your deputy looks for',
      loadFailed: 'What your deputy looks for didn’t load.',
      retry: 'Try again',
    },
    /** #548: under it, open jobs JobDeputy already holds that fit the job titles. */
    firstJobs: {
      title: 'Open jobs that fit',
      line: 'From employers’ own careers pages. Keep the ones you like, and your deputy checks how well they fit.',
      newTab: '(opens in a new tab)',
      posted: 'Posted {date}',
      add: 'Keep this job',
      addLabel: 'Keep this job: {title} at {company}',
      /** On Find jobs: the person has it already, in Jobs for you or in Applications. */
      have: { kept: 'Kept', applied: 'Applied' },
      haveLabels: { kept: 'Kept: {title} at {company}', applied: 'Applied: {title} at {company}' },
      adding: 'Keeping…',
      reading: 'Your deputy is reading {title}. It lands here in a moment.',
      /** Its search ended without it: closed meanwhile, or not a fit after all. */
      notKept:
        '{title} wasn’t kept: it may have closed, or it doesn’t fit your settings. Its posting says more.',
      failed: '{title} couldn’t be read just now. You can still open its posting.',
    },
    /** The jobs not applied to yet, in the jobs table (#52 PR C). */
    /** The cards: filters, sort, each company's group, and a card's actions. */
    cards: {
      filtersLabel: 'Show',
      filters: { all: 'All', strong: 'Strong fit', week: 'New this week', remote: 'Remote' },
      sortLabel: 'Sort by',
      sort: { fit: 'Best fit', newest: 'Newest' },
      count: { one: '1 job', other: '{count} jobs' },
      score: '{score} / 100',
      posted: 'Posted {date}',
      found: 'Found {date}',
      tailor: 'Tailor résumé',
      apply: 'Open & apply',
      skip: 'Skip',
      skipped: 'Skipped {title}.',
      undo: 'Undo',
      /** Read out after a card's buttons: which job. */
      forJob: '{action}: {title} at {company}',
      noneFiltered: 'No matches with this filter.',
      showAll: 'Show all',
    },
    list: {
      title: 'Jobs for you',
      loading: 'Loading your jobs',
      loadFailed: 'Your jobs didn’t load.',
      retry: 'Try again',
      emptyTitle: 'No jobs yet',
      emptyLine:
        'Give your deputy a careers page in Find jobs. The best roles at each company land here.',
      /** The empty Jobs for you tab points to Find jobs. */
      toSearch: 'Go to Find jobs',
      /** #1036: the person's own filters; {list}: "4 from companies you leave out". */
      leftOut: 'Left out by your filters: {list}.',
      /** Past the API's most (500): the rest are not shown. */
      truncated: 'Showing your best {count} jobs.',
      columns: {
        job: 'Job',
        company: 'Company',
        where: 'Where',
        fit: 'Fit',
        score: 'Résumé covers',
        posted: 'Posted',
      },
      /** #51 PR C: no tailored résumé has scored the job yet. */
      scoreNone: 'Résumé not tailored yet',
      /** #121: the column's mark for no résumé yet (read out as scoreNone). */
      scoreDash: '—',
      /** #121: a phone's row line: how much of the job the tailored résumé covers. */
      compactScore: 'Résumé covers {score}%',
      /** #165: a version with no match for the job (the phone line; the column says scoreNone). */
      compactNotScored: 'Résumé not scored',
      /** #188: the job's cover letter is ready (under the résumé match, and on the phone line). */
      letterReady: 'Cover letter ready',
      /** #121: a phone's row line: when posted. */
      compactPosted: 'Posted {date}',
      /** #551: one of the day's top 3 (under when it was posted, and on the phone line). */
      dailyPick: 'Daily pick, {date}',
      /** The board gave no date. */
      postedNone: 'Not given',
      /** The board gave no place. */
      whereNone: 'Not given',
      /** #52 PR E: under the company's name while applying there waits (0013). */
      coolingDown: 'Cooling down until {date}',
      /**
       * #554: under the company's name, for a person who needs visa sponsorship in the job's
       * country: the posting's word, else its employer's government record (never a promise; no
       * record shows nothing). The pane says it in full, with its source.
       */
      sponsor: {
        uscis_h1b: 'H-1B: {count} approvals, FY{year}',
        uscis_h1b_one: 'H-1B: 1 approval, FY{year}',
        /** A US record with no count or year (not expected). */
        uscis_h1b_plain: 'Has sponsored H-1B visas',
        uk_sponsor_register: 'Licensed UK visa sponsor',
        offered: 'Posting offers sponsorship',
        not_offered: 'Posting says no sponsorship',
      },
      /** A job opened here left Jobs for you without this page's doing (another tab, or a crawl). */
      left: '{title} at {company} is no longer in Jobs for you: it was marked as applied elsewhere, or its posting closed.',
    },
    /** #1037: a job put aside, with an optional reason, its undo, and the list of them. */
    aside: {
      action: 'Not for me',
      /** Read out on the button: which job. */
      actionLabel: 'Not for me: {title} at {company}',
      saving: 'Putting it aside…',
      /** In the job's place, once it is put aside. */
      done: 'Put aside: {title} at {company}.',
      /** On the chosen reason, on a phone: a press takes it off, and the others are back. */
      unchoose: '×',
      /** Names the choices under it; none has to be pressed. */
      why: 'Want to say why?',
      reasons: {
        level: 'Wrong level',
        place: 'Wrong place',
        pay: 'Pay too low',
        kind: 'Wrong kind of work',
        company: 'Not this company',
        other: 'Something else',
      },
      reasonFailed: 'That reason didn’t save. Try again.',
      /**
       * #1037: after a reason, the one change to the saved search settings that goes with it. Made
       * only by its button; `done` is said then, with Undo.
       */
      offer: {
        company: {
          ask: 'Leave out {company} from now on?',
          yes: 'Leave out {company}',
          done: '{company} is left out of your jobs now.',
        },
        pay: {
          ask: 'Set your lowest pay to {pay}, just above this job’s?',
          yes: 'Set it to {pay}',
          done: 'Your lowest pay is now {pay}. It counts from your next search.',
        },
        level: {
          ask: 'Take {level} off the levels you look for?',
          yes: 'Take {level} off',
          done: '{level} is off the levels you look for. It counts from your next search.',
        },
        saving: 'Saving…',
        /** Read out on its Undo: which one (the job’s own Undo is above it). */
        undoLabel: 'Undo the change to your search settings',
        undone: 'Undone. Your search settings are as they were.',
        /** Undo, once the same setting was changed in another place: it is left alone. */
        undoChanged: 'You changed this setting somewhere else since, so it stays as it is now.',
        /** The settings changed between the offer and the yes. */
        conflict: 'Your search settings changed somewhere else, so this didn’t save.',
        /** Where there is no one change to offer: the way to the settings themselves. */
        links: {
          workplace: 'Change remote, hybrid or on-site',
          words: 'Change the titles you leave out',
        },
      },
      /** The list: how to open it, and back. */
      open: 'Jobs you put aside',
      close: 'Back to your jobs',
      title: 'Jobs you put aside',
      line: 'You won’t be shown these again unless you bring them back.',
      loading: 'Loading the jobs you put aside',
      loadFailed: 'The jobs you put aside didn’t load.',
      emptyTitle: 'Nothing put aside',
      emptyLine: 'Press Not for me on a job, and you find it here.',
      on: 'Put aside {date}.',
      /** After it, the reason they gave. */
      said: 'You said: {reason}.',
      closed: 'Its posting has closed',
      newTab: '(opens in a new tab)',
      bringBack: 'Bring back',
      bringBackLabel: 'Bring back: {title} at {company}',
      bringing: 'Bringing it back…',
      /** Brought back, but the person’s filters or the company’s other jobs leave it out now. */
      notListed:
        '{title} at {company} is no longer put aside, but it isn’t in Jobs for you right now: your filters or the company’s other jobs leave it out.',
      /** #1037: the list’s own `left`, where jobs can be put aside too. */
      leftOrAside:
        '{title} at {company} is no longer in Jobs for you: it was put aside or marked as applied elsewhere, or its posting closed.',
      /** In the list, a job that can’t be brought back any more. */
      gone: '{title} at {company} is no longer here: it was marked as applied elsewhere, or removed.',
    },
    /**
     * #51 PR C (decision 0015): in the job pane, the company's tailored résumé: one for its top
     * jobs, with this job's ATS match score (80% is ready), and the keywords it still misses.
     */
    tailor: {
      title: 'Your résumé for {company}',
      intro:
        'Your deputy rewrites your default résumé for this company’s top jobs, using only what your résumé and profile show.',
      start: 'Tailor résumé',
      again: 'Re-tailor',
      starting: 'Starting…',
      /** A refused start (429, #212): the month's runs with the person's own key. */
      ownKeyLimit:
        'You’ve made this month’s {max} résumés and cover letters with your own AI key. Make more from {date}.',
      ownKeyLimitNoDate:
        'You’ve made this month’s {max} résumés and cover letters with your own AI key. Make more next month.',
      /** The free model's runs (own-key runs are not counted here). #847: never "runs" on screen. */
      allowance:
        '{left} free tailored résumés and letters left this month. Ones made with your own AI key don’t count.',
      allowanceOne:
        '1 free tailored résumé or letter left this month. Ones made with your own AI key don’t count.',
      allowanceNone:
        'You’ve used this month’s {perMonth} free tailored résumés and letters. More from {date}, or use your own AI key.',
      working: 'Tailoring your résumé for {company}…',
      workingLine: 'This takes a minute or two. You can keep browsing.',
      /** #124: an edit at work (no AI: only its files are made). */
      editing: 'Saving your edits to the résumé for {company}…',
      editingLine: 'This takes a few seconds.',
      /** Read out (not shown) when a run followed in the pane ends ready. */
      readyNow: 'Your résumé for {company} is ready.',
      readyNowScore:
        'Your résumé for {company} is ready: it covers {score}% of what this job asks for.',
      /** A version's file name when it has none (never expected). */
      fileNameFallback: 'Résumé.pdf',
      /**
       * The ATS match of the tailored résumé for this job (0015), then the base résumé's under
       * it. #847: said as one sentence, under the job's fit.
       */
      score: 'Your résumé covers {score}% of what this job asks for',
      /** A tailored résumé with no number for this job, in the pane. */
      scoreUnscored: 'Résumé not scored for this job',
      /** #165: nothing in the posting counts toward a match (no keywords, or only optional ones). */
      scoreNone: 'Not scored',
      /**
       * In the pane, for any unscored job: true whatever the cause (no keywords read, an edit
       * made after they changed, or none that count), which the score doesn't record (#165).
       */
      scoreNoKeywords: 'This version has no match score for this job.',
      /** With scoreNoKeywords, when the job has a fit. */
      scoreFitStill: 'Its fit still shows how well it suits you.',
      base: 'Base résumé {score}%',
      baseNone: 'Base résumé not scored',
      ready: 'Ready to apply: 80% or more.',
      below: 'Below 80%. You can still apply.',
      /**
       * #611: an assistant's draft scored against the skills JobDeputy found in code (no AI has
       * read the job): a skills match, never said as what the résumé covers, or held to its 80%.
       */
      scoreSkills: 'Skills match: {score}%',
      scoreSkillsOnly:
        'Skills only: no AI has read this job yet, so job titles, degrees and soft skills aren’t counted.',
      /** The job was not among the company's top jobs when this version was made. */
      notIncludedShort: 'Made before this job showed. Re-tailor to include it.',
      /** #121, #854: the skills to ask about, beside Why?. */
      gaps: '{count} skills to check',
      gapsOne: '1 skill to check',
      /** #854: behind Why?, over the questions. */
      raise: 'Raise your score',
      /** One skill at a time, in the deputy’s words. */
      question: 'This job asks for {skill}. Do you have it?',
      questionCount: '{at} of {of}',
      questionsDone: 'That’s every skill this job asks about.',
      seeAll: 'See all {count}',
      oneAtATime: 'One at a time',
      /** How the résumé stands, beside its closed section’s name. */
      notes: {
        none: 'Not made yet',
        ready: 'Ready',
        working: 'Tailoring…',
        drafted: '{name} drafted one',
      },
      /** #1023: the same question before there is a résumé for the job, from the skills it names. */
      before: {
        title: 'Skills to check',
        line: 'Say which ones you have, and your tailored résumé can use them.',
        question: 'This job names {skill}. Do you have it?',
        questionsDone: 'That’s every skill to check for this job.',
        added: '{skill} was added to your profile.',
        skipSaid: '{skill} is marked as not for you.',
      },
      gapsLine: 'Adding the skills you have, then re-tailoring, can raise your match.',
      /** Only keywords the résumé already backs: nothing to add, a re-tailor may fit them in. */
      gapsLineProven: 'What you told your deputy backs these. Re-tailoring may fit them in.',
      showAll: 'Show all {count}',
      showFewer: 'Show fewer',
      /** #121: the résumé's actions: Preview, a Download menu, and ⋯ (Edit, Re-tailor). */
      download: 'Download',
      /** Read after Download (not shown), naming it apart from the letter's. */
      downloadOf: 'the résumé',
      /** The same, beside the pane’s next step. */
      downloadHere: 'your résumé',
      pdf: 'PDF',
      docx: 'DOCX (Word)',
      moreName: 'More for this résumé',
      editItem: 'Edit',
      /** #249: approve this résumé for an assistant's automatic applications. */
      approve: 'Approve for auto-apply',
      approving: 'Approving',
      approved: 'Approved for auto-apply',
      unapprove: 'Remove approval',
      approvedSaid: 'Approved for auto-apply.',
      unapprovedSaid: 'No longer approved for auto-apply.',
      approveFailed: 'That didn’t save. Try again.',
      startingLine: 'Starting a new version…',
      /** Keywords the résumé proves, that the draft could not fit. */
      missingProven: 'You have these, but they aren’t fitted in',
      /** Keywords the résumé doesn't show: only the user can say they have them. */
      missingUnproven: 'Not in your résumé',
      missingUnprovenLine: 'Only add a skill you really have. It’s saved to your profile.',
      have: 'I have this',
      /** The button's name: its visible words first (WCAG label in name), then the skill. */
      haveName: 'I have this: {skill}',
      /** #614: the other two answers, each asked once; Undo takes one back. */
      learn: 'I’ll learn it',
      learnName: 'I’ll learn it: {skill}',
      skip: 'Not for me',
      skipName: 'Not for me: {skill}',
      learning: 'You’ll learn it',
      skipped: 'Not for you',
      undo: 'Undo',
      undoName: 'Undo: {skill}',
      learnSaid: '{skill} is on your learning list. It won’t be shown as a skill you have.',
      skipSaid: '{skill} won’t be listed as missing again.',
      undoSaid: 'Your answer for {skill} was removed.',
      answerFailed: 'Couldn’t save your answer for {skill}. Try again.',
      adding: 'Adding…',
      addedShort: 'Added',
      added: '{skill} was added to your profile. Re-tailor to use it.',
      addFailed: 'Couldn’t add {skill}. Try again.',
      profileNeeded: 'Save your profile first, then add skills to it.',
      toProfile: 'Go to Profile',
      skillsFull:
        'Your profile has 100 skills, the most it holds. Remove one on your profile first.',
      coverage: 'Part of your résumé couldn’t be read, so this version may leave some of it out.',
      /** #51 PR C2: the résumé in a wide dialog, from the same blocks as its files. */
      preview: {
        open: 'Preview',
        title: 'Your résumé for {company}',
        line: 'What the PDF and DOCX hold, laid out the same way.',
        close: 'Close',
        label: 'Résumé preview',
        loading: 'Loading your résumé',
        loadFailed: 'Your résumé didn’t load.',
        retry: 'Try again',
        unavailable: 'This version’s résumé isn’t available. Re-tailor to make a new one.',
        /** A re-tailor ended while the preview was open: it shows the new version now. */
        newer: 'Your re-tailored résumé is ready. This preview switches to it.',
      },
      /** #124: the user's own edit of a ready version, in a wide dialog. */
      edit: {
        open: 'Edit',
        title: 'Edit your résumé for {company}',
        line: 'Your words, saved as a new version: it is scored again and its PDF and DOCX are made from it. No AI is used, and it doesn’t count toward your free tailored résumés and letters.',
        loading: 'Loading your résumé',
        loadFailed: 'Your résumé didn’t load.',
        summary: 'Summary',
        skills: 'Skills',
        skillsHint: 'One group per line of your résumé. Separate skills with commas.',
        groupN: 'Group {n}',
        itemsUnnamed: 'Skills in group {n}',
        addGroup: 'Add a group',
        /** #635: the skills being learned, as the file shows them; removed whole. */
        learning: 'Currently learning: {skills}',
        removeLearning: 'Remove currently learning',
        removeGroup: 'Remove {group}',
        /** Each group's remove, read out with its name (removeGroup). */
        remove: 'Remove',
        /** A point's remove button, shown (its name says which point). */
        removeMark: '×',
        close: 'Close',
        experience: 'Experience',
        projects: 'Projects',
        bullet: 'Point {n} for {entry}',
        addBullet: 'Add a point',
        addBulletTo: 'Add a point to {entry}',
        removeBullet: 'Remove point {n} from {entry}',
        /** The rest of the résumé, not edited here. */
        rest: 'Your contact details, education, and certifications stay as they are.',
        save: 'Save as a new version',
        saving: 'Saving…',
        cancel: 'Cancel',
        /** Checked here before sending. */
        unnamedGroup: 'Name each skills group, or remove it.',
        /** Save with nothing changed: nothing is sent. */
        nothing: 'Nothing changed, so there’s nothing to save.',
        emptyGroup: 'Add a skill to {group}, or remove it.',
        tooLong: '“{item}…” in {group} is too long: {max} characters at most.',
        /** An entry's name in the form; one named like another gets its place. */
        entryLabel: '{title}, {employer}',
        sameName: '{label} ({n})',
        tooMany: '{group} has too many skills: {max} at most.',
        invalid: 'Something here can’t be saved. Check each field and try again.',
        failed: 'Your edits didn’t save. Try again.',
        offline: 'You’re offline, so your edits didn’t save. Try again once you’re back online.',
        busy: 'A résumé for {company} is being made (perhaps an assistant’s draft). Save again once it’s ready.',
        limit: 'You’ve saved this month’s {max} edits. Edit again from {date}.',
        limitNoDate: 'You’ve saved this month’s {max} edits. Edit again next month.',
        /** A version made before its résumé was kept as data: nothing to edit. */
        unavailable: 'This version can’t be edited. Re-tailor to make one you can edit.',
        notReady: 'This version can’t be edited now. Close this and try the newest one.',
      },
      downloadPdf: 'Download PDF',
      downloadDocx: 'Download DOCX',
      downloading: 'Preparing…',
      downloadFailed: 'The download didn’t start. Try again.',
      made: 'Made {date}',
      failedTitle: 'This tailoring didn’t finish.',
      /** #124: an edit whose files weren't made (the version it came from is still there). */
      editFailedTitle: 'Your edits weren’t saved as a new version.',
      /** POST refusals (apps/api/src/tailoring.ts codes). */
      busy: 'A résumé for this company is being made (perhaps an assistant’s draft).',
      modelNeeded:
        'Tailoring needs an AI model. Choose the free one, or a key you saved, in Settings, then Your own AI key.',
      /** #197: the link with `modelNeeded` and `keyNotUsable` (the cover letter's too). */
      toAiModel: 'Go to Your own AI key',
      /** 422 ai-key-not-usable: the key the run would use is missing or doesn't work. */
      keyNotUsable:
        'Your AI key is missing or doesn’t work. Check it in Settings, then Your own AI key, or choose the free model there.',
      noResume: 'Upload a résumé (PDF or DOCX with text) and make it your default first.',
      toResumes: 'Go to Résumés',
      noJobs: 'This company has no jobs shown for you now.',
      startFailed: 'That didn’t start. Try again.',
      /** #275: the platform paused new AI work to keep costs down. */
      paused:
        'JobDeputy has paused new tailoring for a while to keep costs down. Everything you saved is still here. Try again later.',
      /** The answer to Tailor was lost: it may have started (and used a free run). */
      unsure: 'We couldn’t tell whether that started. If it did, it shows here in a moment.',
      offline: 'You’re offline, so that didn’t start. Try again once you’re back online.',
      loadFailed: 'Your tailored résumés didn’t load.',
      retry: 'Try again',
    },
    /** #51 PR D: the job pane's cover letter, below the résumé (1 letter = 1 free run). */
    letter: {
      title: 'Cover letter',
      /** #121: one line until a letter is written (optional; the free runs are said once, at the foot). */
      none: 'Optional. Not written yet.',
      /** In its place when the month's free runs are used. */
      noRuns:
        'Optional. No free tailored résumés and letters left this month, unless you use your own AI key.',
      /** #854: how the letter stands, beside its closed section’s name. */
      notes: {
        none: 'Optional',
        ready: 'Ready',
        working: 'Writing…',
        drafted: '{name} drafted one',
      },
      /** Under a written letter's Rewrite, when the month's free runs are used. */
      noRunsAgain:
        'No free tailored résumés and letters left this month for a rewrite, unless you use your own AI key.',
      start: 'Write cover letter',
      again: 'Rewrite',
      starting: 'Starting…',
      /** A refused Write (429): said in full, as the résumé section's line. */
      allowanceRefused:
        'You’ve used this month’s {perMonth} free tailored résumés and letters. More from {date}, or use your own AI key.',
      working: 'Writing your cover letter…',
      workingLine: 'This takes about a minute. You can keep browsing.',
      /** Read out (not shown) when a run followed in the pane ends ready. */
      readyNow: 'Your cover letter is ready.',
      fromTailored: 'Written {date}, from your résumé tailored for {company}.',
      fromBase: 'Written {date}, from your base résumé.',
      copyText: 'Copy text',
      /** The buttons' names: the visible words first (WCAG label in name), then what they act on. */
      downloadPdfName: 'Download PDF of the cover letter',
      downloadDocxName: 'Download DOCX of the cover letter',
      /** #121: read after the Download menu's word (not shown), naming it apart from the résumé's. */
      downloadOf: 'the cover letter',
      /** The company's résumé is being tailored now: a letter asked for now won't use it. */
      tailoringNow:
        'Your résumé for {company} is being tailored. Wait for it to finish if you want this letter written from it.',
      copied: 'Copied. Paste it into the application’s cover letter box.',
      /** The browser refused the clipboard: the text can still be selected in the preview. */
      copyFailed:
        'Your browser didn’t allow copying. Select the letter’s text in Preview and copy it.',
      copyLoading: 'The letter is still loading. Try again in a moment.',
      copyUnread: 'The letter didn’t load, so it wasn’t copied. Try again.',
      /** A letter's file name when it has none (never expected). */
      fileNameFallback: 'Cover letter.pdf',
      preview: {
        open: 'Preview',
        openName: 'Preview the cover letter',
        title: 'Your cover letter for {company}',
        line: 'What the PDF and DOCX hold, laid out the same way. Copy text leaves out the contact lines.',
        close: 'Close',
        label: 'Cover letter preview',
        loading: 'Loading your cover letter',
        loadFailed: 'Your cover letter didn’t load.',
        retry: 'Try again',
        unavailable: 'This letter isn’t available. Rewrite to make a new one.',
        /** A rewrite ended while the preview was open: it shows the new letter now. */
        newer: 'Your rewritten letter is ready and shown here.',
      },
      failedTitle: 'This cover letter wasn’t written.',
      /** POST refusals (apps/api/src/cover-letters.ts codes). */
      busy: 'A cover letter for this job is already being written.',
      modelNeeded:
        'Cover letters need an AI model. Choose the free one, or a key you saved, in Settings, then Your own AI key.',
      noJobs: 'This job has closed or is no longer shown, so no letter can be written for it.',
      noCompany: 'We couldn’t find this company’s name, so a letter can’t be written for it.',
      /** The answer to Write was lost: it may have started (and used a free run). */
      unsure: 'We couldn’t tell whether that started. If it did, it shows here in a moment.',
      loadFailed: 'Your cover letters didn’t load.',
      retry: 'Try again',
    },
    /**
     * #287: an assistant's draft (save_drafts, save_letter_draft) in the résumé and letter
     * sections: the person previews it, and uses it or not. `{name}`: the assistant's name
     * (Claude), or `someone` / `someoneStart` for an app the registry doesn't name.
     */
    draft: {
      someone: 'an assistant',
      someoneStart: 'An assistant',
      resumeTitle: '{name} drafted a résumé for this company',
      letterTitle: '{name} drafted a cover letter for this job',
      /** Under the title: when, and that the person's reading is the check. */
      line: 'Drafted {date}. JobDeputy checked it, but only you know it’s all true: read it before you use it.',
      /** A résumé draft's own match for this job (its scores, made with no AI). */
      score: 'It covers {score}% of what this job asks for.',
      /** #611: scored against the skills JobDeputy found in code: skills only. */
      scoreSkills:
        'Skills match for this job: {score}%. Skills only, not everything the job asks for.',
      /** The buttons' names: the visible words first (WCAG label in name), then what they act on. */
      previewName: 'Preview {name}’s draft résumé',
      previewLetterName: 'Preview {name}’s draft cover letter',
      downloadOf: '{name}’s draft résumé',
      downloadLetterOf: '{name}’s draft cover letter',
      previewTitle: '{name}’s draft résumé for {company}',
      previewLetterTitle: '{name}’s draft cover letter for {company}',
      use: 'Use this draft',
      /** Read after Use this draft (not shown), naming it apart from the other card's. */
      useOfResume: '({name}’s résumé)',
      useOfLetter: '({name}’s cover letter)',
      using: 'Using…',
      /** Said once it's used (the card has gone: the section shows it as current). */
      usedResume: 'You’re using {name}’s draft. It’s your résumé for {company} now.',
      usedLetter: 'You’re using {name}’s draft. It’s your cover letter for this job now.',
      /** A draft being made: a quiet line, never the person's own "Tailoring…" or a failure. */
      draftingResume: '{name} is drafting a résumé for this company.',
      draftingLetter: '{name} is drafting a cover letter for this job.',
      /** A used draft, current: in place of "Made {date}" (a letter: "Written {date}…"). */
      madeBy: 'Drafted by {name} {date}. You chose it.',
      /** POST /me/drafts/{id}/use refusals (apps/api/src/draft-use.ts codes). */
      baseChanged:
        'Your résumé changed after this draft was made, so it can’t be used. Ask {name} for a new draft, or tailor again.',
      baseChangedLetter:
        'Your résumé changed after this letter was drafted, so it can’t be used. Ask {name} for a new draft, or write a new letter.',
      superseded: 'You have a newer one than this draft, so it wasn’t used.',
      noJobs: 'The jobs this draft is for are closed or hidden, so it wasn’t used.',
      noJobsLetter: 'This job has closed or is hidden, so the draft wasn’t used.',
      notReady: 'This draft can’t be used any more.',
      tryAgain: 'Something changed at the same moment, so the draft wasn’t used. Try again.',
      failed: 'The draft wasn’t used. Try again.',
      offline: 'You’re offline, so the draft wasn’t used. Try again once you’re back online.',
      /** The answer was lost: it may have been used. The section reads again and shows which. */
      unsure: 'We couldn’t tell whether the draft was used. If it was, it shows here in a moment.',
    },
    /**
     * #854: the top of the job pane: where the job stands, and its one next step
     * (`job-next-step.ts` decides which).
     */
    next: {
      /** Nothing made yet: how well it fits, in words. */
      fits: {
        strong: 'Fits you: a strong fit',
        good: 'Fits you: a good fit',
        stretch: 'A stretch for you',
        unscored: 'New for you',
      },
      titles: {
        loading: 'Checking where this job stands…',
        unread: 'Your tailored résumés didn’t load.',
        tailoring: 'Getting your résumé ready…',
        review: 'Résumé ready to review',
        ready: 'Ready to apply',
        cooling: 'Ready, but you can’t apply here yet',
        'no-link': 'Ready to apply',
        draft: '{name} drafted your résumé',
        'no-allowance': 'No free résumés left this month',
        failed: 'This tailoring didn’t finish.',
        closed: 'This job has closed',
        applied: 'Applied',
      },
      lines: {
        loading: 'Your deputy is looking for a résumé made for this company.',
        new: 'Your deputy tailors your résumé to this job. You check it before you apply.',
        review: 'Read it first: only you know it’s all true.',
        /** Read already, and short of the 80% line. */
        below:
          'It covers {score}% of what this job asks for. You can still apply, or see Why? to raise it.',
        ready: 'Download your résumé, attach it on the employer’s site, and click Submit there.',
        noLink: 'You added this job without a link. Apply where you found it, then say so here.',
        draft: 'JobDeputy checked it, but only you know it’s all true: read it before you use it.',
        draftRead: 'If it’s all true, make it your résumé for {company}.',
        noAllowance: 'More from {date}, or use your own AI key.',
        closed: 'The employer isn’t taking applications for it any more.',
        unread: 'Check your connection, then try again.',
      },
      /** #905: in the main button's place while the résumés are read. */
      loading: 'Loading…',
      start: 'Get my application ready',
      review: 'Review your résumé',
      reviewDraft: 'Review the draft',
      ownKey: 'Use your own AI key',
      otherJobs: 'See your other jobs',
      /** Quiet, beside the main button, until there is a tailored résumé. */
      withoutTailoring: 'Apply without tailoring',
    },
    /** In the job pane: applying (#52 PR C; the prototype's "Did you apply?" check). */
    apply: {
      manual: 'Apply on the employer’s site',
      manualHint: 'Opens the application in a new tab. You fill it in there yourself.',
      /** #248 (decision 0028): never "Auto apply": it fills the form; you submit. */
      auto: 'Fill the form for me',
      soon: 'Soon',
      autoHint: 'Soon your deputy fills in applications for you, through its browser extension.',
      /** #54 PR D: Fill the form for me, through the browser extension. */
      autoOpening: 'Opening…',
      autoChecking: 'Checking for the JobDeputy extension…',
      autoReady:
        'Opens the application in a new tab and fills it in with your saved answers. You review it and click Submit.',
      autoSignIn:
        'Opens the application and fills it in. Sign in to the JobDeputy extension from your browser’s toolbar first.',
      autoMissing:
        'Add the JobDeputy browser extension, and your deputy fills in this application for you.',
      /** #55: a browser the extension isn't made for, or a phone. */
      autoOtherBrowser:
        'Your deputy fills in forms in Chrome or Edge on a computer. Here, apply on the employer’s site.',
      /** Not a job site whose form the site can open. */
      autoNoSite:
        'Your deputy fills in Greenhouse, Lever and Ashby applications for now. Apply on the employer’s site for this one.',
      /** The extension fills on this job site only once turned on in it. */
      autoSiteOff:
        'Turn on {site} in the JobDeputy extension, from your browser’s toolbar, and your deputy can fill in this form.',
      autoSites: { greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby' },
      /** The job's posting couldn't be read, so its form isn't known. */
      autoJobFailed:
        'Couldn’t check whether your deputy can fill in this form. Close the job and open it again.',
      /** A job without the posting's ID: its form isn't known. */
      autoNoForm:
        'Couldn’t find this job’s application form. Apply on the employer’s site instead.',
      autoCooling: 'Off while you can’t apply to this company.',
      autoFailed: {
        signedOut:
          'Sign in to the JobDeputy extension from your browser’s toolbar, then try again.',
        cantOpen:
          'The extension couldn’t open this application. Apply on the employer’s site instead.',
        noAnswer: 'The extension didn’t answer. Try again, or apply on the employer’s site.',
        /** Reached, but no answer in time: the form may have opened anyway. */
        late: 'The extension took too long to answer. If it opened the application, finish it there.',
      },
      /** Asked once Apply on the employer's site has opened the employer's page. */
      ask: 'Did you apply?',
      askLine: 'Say so only if you sent the application on the employer’s site yourself.',
      yes: 'I applied',
      no: 'Not yet',
      saving: 'Saving…',
      failed: 'That didn’t save. Try again.',
      offline: 'You’re offline, so that didn’t save. Try again once you’re back online.',
      /** Said once it is saved: the job leaves Jobs for you. */
      applied: 'Marked as applied: {title} at {company}. It’s in Applications now.',
      undo: 'Undo',
      undoing: 'Undoing…',
      undone: '{title} at {company} is back in Jobs for you.',
      undoFailed: 'Couldn’t undo that. Try again.',
      /** The job moved on elsewhere (another tab): Undo goes. */
      undoChanged: 'Couldn’t undo: this job was changed elsewhere.',
      /**
       * #52 PR E (0013): the company had the most applications for now, so applying is off.
       * `{applications}` and `{days}` are `applications` and `days` below.
       */
      cooling:
        'You reached the limit of {applications} to {company} in {days}. You can apply here again from {date}.',
      /** The same, when the rule itself is not known. */
      coolingShort:
        'You reached the limit of applications to {company} for now. You can apply here again from {date}.',
      /**
       * #539: applying is off because another of the company's jobs has an automatic packet
       * still out (#531), not because the limit was reached. Approved wording (2026-12-12).
       */
      coolingHeld:
        'Your deputy is applying to {company} now. You can apply here again from {date}.',
      applications: { one: '{count} application', other: '{count} applications' },
      days: { one: '{count} day', other: '{count} days' },
      /** I applied was refused: the company reached the limit meanwhile (another tab). */
      coolingRefused:
        'That wasn’t saved: you reached the limit of applications to this company for now.',
    },
  },
  /** The Applications tab (#52 PR D): the jobs applied to, each with its stage. */
  /** #1213: practise an interview for a job applied to, on the person's own AI key. */
  practicePage: {
    /** In the menu, and the browser's tab. */
    menu: 'Interview prep',
    title: 'Practise an interview',
    intro: 'Choose a job you applied to. The questions come from its posting and your résumé.',
    open: 'Practise interview',
    openFor: 'Practise interview: {title} at {company}',
    back: 'Choose another job',
    loading: 'Loading your applications',
    loadFailed: 'Your applications didn’t load.',
    table: {
      label: 'Jobs you can practise for',
      job: 'Job',
      company: 'Company',
      resume: 'Résumé',
      applied: 'Applied',
      stage: 'Stage',
      practise: 'Practise',
      practiseFor: 'Practise for {title} at {company}',
    },
    resume: { tailored: 'Tailored for {company}', usual: 'Your default résumé' },
    empty: {
      title: 'No applications to practise for yet',
      line: 'Once you apply to a job, you can practise its interview here.',
      action: 'See jobs for you',
    },
    noKey: 'Add your AI key to practise',
    /** What the person's key still needs, as the chat says it. */
    key: {
      notChosen: {
        line: 'To practise, choose your own key as your AI model.',
        action: 'Choose your key',
      },
      checking: {
        line: 'Your {provider} key is being checked. You can practise as soon as it’s ready.',
        action: 'See your key',
      },
      stalled: {
        line: 'The check of your {provider} key didn’t finish.',
        action: 'Check your key',
      },
      invalid: { line: 'Your {provider} key doesn’t work. {reason}', action: 'Fix your key' },
      agreement: {
        title: 'One thing before we start',
        line: 'Send the job’s posting, my résumé, my confirmed skills and my practice answers to {provider} with this key, to ask the questions and give feedback. They leave JobDeputy’s Region.',
        required: 'Tick this to practise: your answers go to {provider}.',
        agree: 'Agree and go on',
        saving: 'Saving',
      },
    },
    setup: {
      title: 'Ready to practise for {company}?',
      line: 'I’ll ask you what an interviewer might ask, one question at a time, and tell you how to make each answer stronger.',
      from: 'What I’ll ask about',
      expect: 'What to expect',
      points: [
        '{n} questions: things you’ve done, things you would do, and what the job asks for that your résumé doesn’t show.',
        'You type your answers. Skip any question, or stop whenever you like.',
        'No scores, and nothing made up: only your real experience.',
        'Your answers aren’t saved. They’re gone when you close this tab.',
      ],
      start: 'Start practising',
      starting: 'Writing your questions…',
      key: 'Runs on your own {provider} key, and {provider} bills you for it.',
      toKey: 'See your key',
    },
    questions: {
      count: 'Question {n} of {total}',
      end: 'End practice',
      kinds: {
        did: 'Something you’ve done',
        would: 'What you would do',
        gap: 'Not on your résumé',
      },
      yours: 'Your answer',
      placeholder:
        'Answer as you would in the interview. What happened, what did you do, and how did it end?',
      left: 'Characters left: {left}',
      ask: 'Get feedback',
      reading: 'Reading your answer…',
      skip: 'Skip this question',
      /** The same, with an answer in the box: it is kept. */
      goOn: 'Go on without feedback',
      /** On the first, when the model wrote fewer than were asked for. */
      fewer: {
        one: 'Your model wrote only {count} question this time.',
        other: 'Your model wrote only {count} questions this time.',
      },
      note: 'Feedback can be wrong. Keep what helps you.',
      next: 'Next question',
      finish: 'See what to work on',
      again: 'Change my answer',
      writing: 'Writing your feedback…',
      notices: {
        partial: 'This feedback stopped early, so it may not be complete.',
        cut_short:
          'This feedback was cut short: it reached the longest answer your model may give.',
      },
      feedback: {
        title: 'Your feedback',
        worked: 'What worked',
        stronger: 'Make it stronger',
        job: 'For this job',
      },
    },
    summary: {
      title: 'Nice work. Here’s what to take with you.',
      well: 'You already do this well',
      work: 'Work on this before the interview',
      writing: 'Going over your answers…',
      missing: 'There’s no summary yet.',
      notices: {
        partial: 'This summary stopped early, so it may not be complete.',
        cut_short: 'This summary was cut short: it reached the longest answer your model may give.',
      },
      /** An answer with no feedback. */
      yours: 'Your answer: {answer}',
      each: 'Question by question',
      skipped: 'You skipped this one.',
      again: 'Practise again',
      done: 'Back to Applications',
      note: 'This page isn’t saved. Copy what you want to keep before you close the tab.',
    },
    /** Why a step gave nothing, by its `code` (docs/flows/practice.md), or one of the page's own. */
    problems: {
      'practice-needs-own-key': 'Practice works with your own AI key. Add one, and choose it.',
      'practice-key-checking': 'Your key is still being checked. Try again in a minute.',
      'practice-key-invalid': 'Your key doesn’t work. Check it or replace it.',
      'practice-needs-agreement': 'You haven’t agreed to practice using this key yet.',
      'practice-no-job': 'This job isn’t in your applications any more. Choose another one.',
      'practice-no-posting':
        'JobDeputy doesn’t have this job’s posting, so there is nothing to ask about. Choose another job.',
      'practice-no-resume': 'You have no résumé to practise with yet. Add your résumé first.',
      'practice-resume-not-read':
        'Your default résumé hasn’t been read yet. Tailor a résumé for any job once, then come back.',
      'practice-minute-limit': 'That was a lot in one minute. Try again in {wait}.',
      'practice-minute-limit-now': 'That was a lot in one minute. You can try again now.',
      'practice-daily-limit': 'You’ve done today’s practice. You can practise more from {time}.',
      'cost-paused':
        'JobDeputy has paused practice for a while to keep costs down. Try again later.',
      'practice-key-rejected': 'Your AI provider rejected your key. Check it or replace it.',
      'practice-model-not-found':
        'Your key can’t use the model you chose: the key has no access to it, its name is wrong, or the provider has retired it. Change the model.',
      'practice-no-credit':
        'Your key has no credit or quota left with your AI provider. Add some there, then try again.',
      'practice-model-refused': 'Your AI provider refused this for your model. Try another model.',
      'practice-model-unsupported': 'Practice can’t use this model. Choose another one.',
      'practice-too-long':
        'The posting and your résumé are longer than your model can read. Choose another model.',
      'practice-busy': 'Your AI provider is busy. Try again in a minute.',
      'practice-unavailable': 'Your AI provider stopped responding. Try again in a moment.',
      'practice-no-answer':
        'Your model gave nothing we could show. Try again, or choose another model.',
      'practice-failed': 'Something went wrong on our side. Try again.',
      'account-deleted': 'This account is closed, so practice is too.',
      'signed-out': 'Your session has ended. Sign in again to go on.',
      invalid: 'That couldn’t be sent. Make your answer shorter, then try again.',
      offline: 'JobDeputy can’t be reached. Check your connection, then try again.',
      'cut-off': 'The answer was cut off. Try again.',
      unknown: 'That didn’t work. Try again in a moment.',
    },
  },
  applicationsPage: {
    /** #1219: the tabs over the list, one per stage. */
    allTab: 'All',
    stagesLabel: 'Applications by stage',
    stageEmpty: 'No applications at this stage.',
    title: 'Every job you’ve applied to.',
    intro: 'Keep each one’s stage up to date as you hear back.',
    /** The stage chips over the table (today's stages, agreed; Closed: rejected or withdrawn). */
    chips: {
      label: 'Show applications by stage',
      stages: {
        all: 'All',
        applied: 'Applied',
        interviewing: 'Interviewing',
        offer: 'Offer',
        closed: 'Closed',
      },
    },
    list: {
      title: 'Your applications',
      /** #121: a link to an application whose own read failed (not gone): Try again. */
      linkFailed: 'That application didn’t load.',
      /** #121: in an open job's header, in place of applying (it's done). */
      appliedOn: 'You applied on {date}.',
      loading: 'Loading your applications',
      loadFailed: 'Your applications didn’t load.',
      retry: 'Try again',
      emptyTitle: 'No applications yet',
      emptyLine: 'When you mark a job as applied in Jobs for you, it moves here.',
      /** The empty Applications tab points to Jobs for you. */
      toMatches: 'Go to Jobs for you',
      /** #869: past the first 50, while the rest are read by themselves. */
      loadingRest: 'Loading the rest…',
      restFailed: 'The rest of your applications didn’t load.',
      /** #1038: the list as a spreadsheet file (CSV), made in the browser. */
      download: {
        button: 'Download my applications',
        /** Older ones aren’t loaded yet, or didn’t load: a file now would miss them. */
        waiting: 'You can download once the rest have loaded.',
        /** Read out as the file starts to download. */
        started: 'Your download has started.',
        fileName: 'jobdeputy-applications-{date}.csv',
        /** The file’s first row. */
        columns: {
          company: 'Company',
          title: 'Title',
          place: 'Place',
          link: 'Link',
          stage: 'Stage',
          applied: 'Date applied',
          changed: 'Stage last changed',
          followUp: 'Follow-up date',
          contactName: 'Contact name',
          contactEmail: 'Contact email',
          contactLink: 'Contact link',
          note: 'Your note',
        },
      },
      /** #850: on a card, before the day it was applied to. */
      applied: 'Applied',
      /** #850: the groups, each with its count ("3+" while older applications aren’t loaded). */
      groups: { needsYou: 'Needs you', waiting: 'Waiting', closed: 'Closed' },
      someCount: '{count}+',
      /** #850: the one next thing on a card. */
      next: {
        due: 'Follow up today',
        planned: 'Follow up on {date}',
        /** No reminder to come: waiting for a reply, or in interviews. */
        heard: 'Heard back? Update the stage',
        offer: 'Reply to the offer when you’re ready',
        /** Read out on its button: which application it is for. */
        name: '{next}: {title} at {company}',
      },
      /** #555: in an open application: when to follow up, and whom the person deals with. */
      followUp: {
        title: 'Follow-up and contact',
        dueLine: 'No reply yet? It’s time to follow up.',
        planned: 'Reminder on {date}, if there’s no reply.',
        off: 'No reminder set.',
        noContact: 'No contact saved.',
        newTab: '(opens in a new tab)',
        link: 'Their page',
        done: 'I followed up',
        edit: 'Edit',
        editFor: 'Edit the follow-up and contact for {title} at {company}',
        remind: 'Remind me if there’s no reply',
        on: 'Remind me on',
        name: 'Contact’s name',
        email: 'Contact’s email',
        page: 'Contact’s page',
        pageHint: 'Such as their LinkedIn profile.',
        private: 'Only you see this. It’s never shared with an AI assistant.',
        save: 'Save',
        saving: 'Saving…',
        cancel: 'Cancel',
        saved: 'Follow-up and contact saved.',
        /** Read out after I followed up. */
        next: 'Next reminder on {date}.',
        errors: {
          on: 'Choose a date.',
          email: 'Enter an email address, such as name@company.com.',
          link: 'Enter a web address, such as linkedin.com/in/name.',
        },
        failed: 'That didn’t save. Try again.',
        busy: 'That didn’t save: it was busy for a moment. Try again.',
        /** Changed in another tab meanwhile, or no answer (Applications is read again): in the form. */
        form: {
          changed: 'This was changed elsewhere. Press Cancel to see it as it is now.',
          unsure: 'We couldn’t tell if that saved. Press Cancel to see it as it is now.',
        },
        /** The same after I followed up, where it is shown as it is now. */
        pane: {
          changed: 'This was changed elsewhere, so your change wasn’t saved. Check it here.',
          unsure: 'We couldn’t tell if that saved. Check it here.',
        },
        /** Said on the page: it was closed before the save failed. */
        lost: 'The follow-up and contact for {title} at {company} may not have saved. Open it to check.',
        /** Said on the page: the row, and its pane with it, left Applications. */
        missing: '{title} at {company} is no longer in your jobs.',
        undone: '{title} at {company} is no longer marked as applied.',
      },
      /**
       * #1021: in an open application: the person's own note. Its form's other words, and what is
       * said when a save fails, are the follow-up's.
       */
      note: {
        title: 'Your note',
        none: 'No note yet.',
        add: 'Add a note',
        addFor: 'Add a note for {title} at {company}',
        edit: 'Edit',
        editFor: 'Edit your note for {title} at {company}',
        label: 'What do you want to remember?',
        left: 'Characters left: {count}',
        tooLong: 'Too long to save. Characters to remove: {count}',
        /** Read out once saved. */
        saved: 'Note saved.',
        cleared: 'Note cleared.',
        /** Said on the page: it was closed before the save failed. */
        lost: 'Your note for {title} at {company} may not have saved. Open it to check.',
        /** On its card, before the start of the note. */
        onCard: 'Note:',
      },
      /** #125: each opens that file's PDF (a fresh 5-minute link). */
      sent: {
        /** Before the files it was sent with. */
        label: 'Sent:',
        resume: 'Résumé',
        letter: 'Cover letter',
        /** Read out with the link: which application's file it is. */
        resumeFor: 'Résumé sent to {company} for {title} (PDF)',
        letterFor: 'Cover letter sent to {company} for {title} (PDF)',
        downloading: 'Downloading…',
        /** Read out on the button while its file is read. */
        downloadingFor: 'Downloading the {file} sent to {company} for {title}',
        /** Applied with no ready tailored résumé or cover letter for the job then. */
        none: 'Résumé sent: not saved',
        failed: 'The {file} for {title} at {company} didn’t download. Try again.',
        /** Read out once the file is saved. */
        downloaded: 'The {file} for {title} at {company} downloaded.',
        /** Gone for good (for example replaced by newer ones before #125 kept applied ones). */
        gone: 'The {file} for {title} at {company} is no longer available.',
        fileNames: { resume: 'résumé', letter: 'cover letter' },
        /** Opens the sheet to choose what it was really sent with. */
        change: 'Change',
        changeFor: 'Change what you sent to {company} for {title}',
        /** The sheet (#125): what was recorded on applying, changed by the user. */
        sheet: {
          eyebrow: 'Résumé sent',
          title: 'What did you send?',
          line: 'For {title} at {company}. We recorded the newest of each when you applied: choose another if you sent a different one.',
          resume: 'Résumé',
          letter: 'Cover letter',
          /** A version, by when it was made; the one recorded says so. */
          made: 'Tailored {moment}',
          written: 'Written {moment}',
          recorded: 'Recorded',
          none: 'None of these',
          noResumes: 'No tailored résumé for {company} is ready.',
          noLetters: 'No cover letter for this job is ready.',
          loading: 'Loading your résumés and cover letters',
          loadFailed: 'Your résumés and cover letters didn’t load. Close this and try again.',
          save: 'Save',
          saving: 'Saving…',
          cancel: 'Cancel',
          /** Read out once saved. */
          saved: 'Saved what you sent to {company} for {title}.',
          failed: 'That didn’t save. Try again.',
          /** 400 invalid-version: the chosen one is no longer ready (or no longer kept). */
          gone: 'That one is no longer available. Choose another.',
          /** 409: changed in another tab meanwhile (Applications is read again). */
          changed: 'This was changed elsewhere. Close this to see it as it is now.',
          /** 409 try-again: busy for a moment, nothing changed. */
          busy: 'That didn’t save: it was busy for a moment. Try again.',
          /** No answer to the save: it may have saved (Applications is read again). */
          unsure: 'We couldn’t tell whether that saved. Close this to see it as it is now.',
          /** 404: the job is no longer here (Applications is read again). */
          missing: 'The application for {title} at {company} is no longer here.',
          /** 409 not-applied: moved back to Jobs for you elsewhere. */
          undone: '{title} at {company} was moved back to Jobs for you elsewhere.',
        },
      },
    },
    /** A job's stage, set in its card. */
    stage: {
      /** The steps' name, read out; then each step's own. */
      label: 'Stage for {title} at {company}',
      set: '{stage}: stage for {title} at {company}',
      /** Before Rejected and Withdrawn: still open, then closed. */
      orEnded: 'Ended?',
      ended: 'Ended:',
      /** Takes the last change back. */
      undo: 'Undo',
      undoFor: 'Undo: {title} at {company}',
      undoing: 'Undoing…',
      /** Closes the line that says what changed (or what went wrong). */
      dismiss: 'Close this message',
      names: {
        applied: 'Applied',
        interviewing: 'Interviewing',
        offer: 'Offer',
        rejected: 'Rejected',
        withdrawn: 'Withdrawn',
      },
      saving: 'Saving…',
      /** Read out once saved. */
      saved: '{title} at {company}: {stage}.',
      failed: 'The stage for {title} at {company} didn’t save. Try again.',
      offline:
        'You’re offline, so the stage for {title} at {company} didn’t save. Try again once you’re back online.',
      /** Changed in another tab or device meanwhile: the list is read again. */
      changed: '{title} at {company} was changed elsewhere. It shows as it is now.',
    },
  },
  /** Find jobs, its progress and outcome, and the companies (#49), shared by the jobs tabs. */
  jobsPage: {
    find: {
      submit: 'Find jobs',
      /** Read out while the link is sent. */
      sending: 'Sending the link…',
      errors: {
        busy: 'Your deputy is already reading a link. Paste the next one when it’s done.',
        daily: 'You’ve used today’s links. More from midnight UTC.',
        /** #50: the day's GitHub lists (2) are used; single links may still work. */
        dailyLists: 'You’ve used today’s lists. More from midnight UTC; company links still work.',
        /** #50: list runs are switched off for now. */
        listsOff: 'Lists can’t be read right now. Paste a company’s careers link instead.',
        /** #275: the platform paused new searches to keep costs down. */
        paused:
          'JobDeputy has paused new searches for a while to keep costs down. Everything you saved is still here. Try again later.',
        tryLater: 'That didn’t go through. Try again in a moment.',
        /** The API's own words for a refusal it gives no reason for. */
        refused: 'That link can’t be read. Check it, or try another page.',
        /** The free AI runs are used up for now (the platform model). */
        aiUsedUp:
          'You’ve used your AI scoring for now. Your deputy can still rank this link by keywords.',
      },
      /** Beside an AI refusal: send the same link, ranked by keywords only (no AI scores). */
      withoutAi: 'Find jobs without AI scores',
      /** The newest link couldn't be checked on. */
      readFailed: 'Couldn’t check on your last link.',
      retry: 'Check again',
      retrying: 'Checking…',
    },
    /**
     * Why a link can't be read, by the API's reason (packages/shared/src/crawl.ts CRAWL_ERRORS): when
     * it is sent, or when the deputy tried it. A test keeps every reason here.
     */
    linkErrors: {
      invalid_url: 'This is not a web address your deputy can read.',
      blocked_address:
        'This address points to a private or internal network, which your deputy never reads.',
      unsafe_redirect: 'The page sent your deputy somewhere it doesn’t follow.',
      too_many_redirects: 'The page redirected too many times.',
      blocked_by_robots: 'The site asks automated visitors not to read this page.',
      login_required: 'This page needs a sign-in. Your deputy only reads public pages.',
      blocked: 'The site turned your deputy away.',
      not_found: 'The page isn’t there (any more).',
      http_error: 'The site answered with an error.',
      unsupported_content: 'This isn’t a web page (for example a PDF or an image).',
      too_large: 'The page is too large to read.',
      needs_browser:
        'This page only shows its jobs with JavaScript, which your deputy can’t run yet.',
      unreadable_feed:
        'Your deputy couldn’t read this job board’s list. Its format may have changed.',
      not_a_list: 'Your deputy couldn’t find a list of open roles in this repository.',
      tls_error: 'The site’s secure connection is broken (for example an expired certificate).',
      timeout: 'The site took too long to answer.',
      unreachable: 'The site couldn’t be reached.',
      internal: 'Something went wrong on our side.',
      never_read: 'Your deputy doesn’t read this site, so it can’t bring in jobs from this link.',
      not_seen:
        'Your deputy can’t read this job board right now, and it hasn’t seen this job on it.',
      not_read:
        'Your deputy doesn’t read this job board, so it can’t bring in jobs from this link.',
    },
    /** Why the AI didn't score a crawl's jobs (packages/shared/src/ai.ts RELEVANCE_ERRORS). */
    scoringErrors: {
      key_missing: 'Its AI key was deleted, so the jobs weren’t scored.',
      key_invalid: 'Its AI key doesn’t work, so the jobs weren’t scored.',
      key_rejected: 'The AI provider turned the key away while scoring.',
      model_unavailable: 'The AI model was unavailable, so some jobs weren’t scored.',
    },
    /** The deputy at work on the link. */
    working: {
      status: 'Finding jobs',
      speech: 'On it.',
      waiting: 'Waiting for my turn to read {host}…',
      reading: 'Reading {host}…',
      scoring: 'Scoring the jobs at {host} against your roles…',
      /** #50: a GitHub list. */
      readingList: 'Reading the list {host} and choosing the companies that fit you…',
      companies: 'Reading the companies from {host}…',
      /** #50: the bar under the deputy while a list's companies are read. */
      companiesBar: {
        one: '{done} of {count} company read',
        other: '{done} of {count} companies read',
      },
    },
    /** A job's facts, wherever it shows (#49). */
    job: {
      /** Where a job is worked (the API's `onsite`, `hybrid`, `remote`). */
      workplace: { onsite: 'On-site', hybrid: 'Hybrid', remote: 'Remote' },
      /** #1020: its pay as posted, then what it is for ("a year"); India's CTC says what it is. */
      pay: {
        range: '{min}–{max}',
        from: 'From {min}',
        upTo: 'Up to {max}',
        ctc: '{pay}, cost to the company (CTC)',
      },
      /** How well a job fits, from the AI's score (#49). */
      fit: {
        strong: 'Strong fit',
        good: 'Good fit',
        stretch: 'Stretch',
        unscored: 'Not scored yet',
      },
    },
    /** The job open beside the list (#49 PR D): what it is, why it fits, the posting. */
    preview: {
      back: 'Back to Jobs for you',
      /** #121: the same, for a job opened from Applications. */
      backApplications: 'Back to Applications',
      /** #847: the pane's one headline, how well the job fits: "Fit: strong". */
      fitTitle: 'Fit: {fit}',
      /** Each fit as the headline says it (the lists say "Strong fit", `job.fit`). */
      fitWords: {
        strong: 'strong',
        good: 'good',
        stretch: 'stretch',
        unscored: 'not scored yet',
      },
      close: 'Close',
      /** #1020: `{date}` is "3 hours ago" in its first week, then the date. */
      posted: 'Posted {date}',
      /** The number behind the headline, as a detail, then what it means. */
      fitNumber: '{score} of 100',
      score: 'How well this job fits what you are looking for.',
      /** #170: the ATS match lowered the AI's score. */
      capped:
        'Scored {from} of 100 against your roles, lowered to {score}: your résumé has {match}% of this job’s keywords.',
      /** #121: the job's own story, after the steps: why it fits, then the posting. */
      aboutTitle: 'About the job',
      /** #854: beside the headline, closed: what is behind the number. */
      why: 'Why?',
      whyTitle: 'Why it fits',
      whyNone: 'Your deputy ranked this one by keywords only: it has no AI reasons yet.',
      /**
       * #1023: what the posting says next to what the person saved, before any résumé. The posting's
       * list can't tell a must-have from a nice-to-have, so "names", never "required"; and the
       * résumé may show a skill the profile lacks, so never "missing". The level is one they asked
       * for, not the one they are.
       */
      lines: {
        some: 'You have {have} of the {of} skills it names.',
        all: 'You have all {of} skills it names.',
        none: 'None of the {of} skills it names are in your profile yet.',
        levelAsked: '{level}: a level you asked for.',
        levelOther: '{level}: you asked for {asked}.',
        skillsTitle: 'Skills this job names',
        have: 'In your profile',
        notInProfile: 'Not in your profile yet',
        learning: 'Learning',
        notForMe: 'Not for you',
      },
      /** The AI scored it, and gave no reasons. */
      whyNoReasons: 'The AI scored it without giving its reasons.',
      /**
       * #554: visa sponsorship, for a person who needs it in the job's country: the posting's own
       * word, else its employer's government record, with its source and date. Careful words: a
       * record is the past, never a promise, and no record shows nothing (never "doesn't sponsor").
       */
      sponsor: {
        title: 'Visa sponsorship',
        uscis_h1b: 'H-1B: {count} approvals in fiscal year {year} (USCIS)',
        uscis_h1b_one: 'H-1B: 1 approval in fiscal year {year} (USCIS)',
        uscis_h1b_plain: 'Has sponsored H-1B visas (USCIS)',
        uk_sponsor_register: 'Licensed UK visa sponsor (Home Office register)',
        offered: 'The posting says it offers visa sponsorship.',
        not_offered: 'The posting says it won’t sponsor a visa.',
        /** Which employer in the record, and the record's date. */
        matched: 'Matched to “{name}” in the record, as of {date}.',
        note: 'Past sponsorship doesn’t promise sponsorship for this job. Ask the employer before you apply.',
        /** The record's source, a link, then its licence where it asks for a credit. */
        sourceLabel: 'Source:',
        sources: {
          uscis_h1b: {
            label: 'USCIS H-1B Employer Data Hub',
            href: 'https://www.uscis.gov/tools/reports-and-studies/h-1b-employer-data-hub',
          },
          uk_sponsor_register: {
            label: 'Home Office, Register of licensed sponsors: workers',
            href: 'https://www.gov.uk/government/publications/register-of-licensed-sponsors-workers',
          },
        },
        /** The Open Government Licence's own attribution words (the UK register's licence). */
        oglCredit: 'Contains public sector information licensed under the {licence}.',
        oglLicence: {
          label: 'Open Government Licence v3.0',
          href: 'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/',
        },
      },
      /** #1020: the skills read in the posting, as chips. */
      skillsTitle: 'Skills in the posting',
      postingTitle: 'What the posting says',
      postingNone: 'The job board didn’t share this posting’s text. Open it on their site.',
      postingCut: 'The posting is longer: the rest is on their site.',
      /** #121: a long posting shows its first lines until asked. */
      postingMore: 'Show the whole posting',
      postingLess: 'Show less',
      /** #1024: a long section shows its first lines until asked; `{section}` is its heading. */
      sectionMore: 'Show more',
      sectionLess: 'Show less',
      sectionOf: 'of “{section}”',
      /**
       * #1024: names for text the posting put under no heading of its own (else the employer's
       * heading is the name). They say what the text is about, never that something is required.
       */
      sectionNames: {
        start: 'How the posting starts',
        duties: 'The work',
        mustHave: 'What they look for',
        niceToHave: 'Good to have',
        benefits: 'Pay and benefits',
        company: 'About the company',
        legal: 'Equal opportunity statement',
        other: 'More from the posting',
      },
      loading: 'Loading the posting',
      loadFailed: 'The posting didn’t load.',
      /** The job was taken down since the list was read. */
      gone: 'This job isn’t on its board any more.',
      retry: 'Try again',
      openPosting: 'Open the posting',
      /** Read after Open the posting: it opens on the company's site. */
      newTab: '(opens in a new tab)',
      /** #385: a job the person brought, with no link of their own: nothing to open. */
      broughtNoLink: 'You added this job without a link.',
      /**
       * #385: a brought job the deputy matched to a posting it reads: which one, so a wrong
       * match can be told and removed (without its employer when the board names none).
       */
      matched: 'Matched to “{title}” at {company}, a posting your deputy reads.',
      matchedNoCompany: 'Matched to “{title}”, a posting your deputy reads.',
      matchedClosed: 'The employer closed that posting on {date}.',
      matchedGone: 'The posting it was matched to is gone from its board.',
      /** The matched posting couldn't be read just now: the match is there, and can be removed. */
      matchedUnread: 'Matched to a posting your deputy reads. It can’t be shown right now.',
      removeMatch: 'Not the same job? Remove the match',
      removingMatch: 'Removing the match…',
      removeMatchFailed: 'The match wasn’t removed. Try again.',
    },
    /** How the last link went. */
    result: {
      /** #52: after a run that found jobs, to the Jobs for you tab. */
      toMatches: 'See your jobs',
      /** `{count}` is how many jobs the page listed. */
      done: {
        one: 'Done with {host}: {count} job read.',
        other: 'Done with {host}: {count} jobs read.',
      },
      doneEmpty: 'Done with {host}: no jobs on that page.',
      /**
       * The page was read, but nothing on it is in a form the deputy reads yet (the crawl's
       * `no_readable_jobs`): the page may well list jobs, so never say it has none.
       */
      doneUnreadable: 'Done with {host}, but your deputy can’t read the jobs on that page yet.',
      /** Under doneUnreadable: the links it does read. */
      unreadableHint:
        'Try the job’s link on Greenhouse, Lever, Ashby, or Workable, or the company’s jobs page there.',
      /** #374: under the result, when the catalog answered for a board it cannot read now. */
      heldNote:
        'Your deputy can’t read this job board right now. These are the jobs it last saw there, on {date}.',
      heldNoteUndated:
        'Your deputy can’t read this job board right now. These are the jobs it last saw there.',
      stalled: 'Your deputy couldn’t finish {host}. Send the link again to start over.',
      doneNone: 'Done with {host}: no jobs there fit your roles.',
      noScore: 'Your deputy ranked them without AI: {reason}',
      failed: 'Couldn’t read {host}. {reason}',
      tryAnother: 'Check the link, or try another page.',
      /** #50: a list. `{count}` is jobs read; `{companies}` the companies read ("1 company"). */
      listDone: {
        one: 'Done with {host}: {count} job read at {companies}.',
        other: 'Done with {host}: {count} jobs read at {companies}.',
      },
      companies: { one: '{count} company', other: '{count} companies' },
      listNoMatch: 'Done with {host}: none of its roles fit your roles.',
      listNoneRead: 'Done with {host}: none of its companies could be read this time.',
      listNoneFit: 'Done with {host}: no jobs at {companies} fit your roles.',
      listNoJobs: 'Done with {host}: no open jobs at {companies}.',
      listNoneReadable: 'Done with {host}: none of its companies’ sites can be read yet.',
      listSkipped: {
        one: '{count} company skipped: its site can’t be read yet.',
        other: '{count} companies skipped: their sites can’t be read yet.',
      },
      listFailed: {
        one: '{count} company couldn’t be read.',
        other: '{count} companies couldn’t be read.',
      },
      listBusy: {
        one: '{count} company was already being read from another link.',
        other: '{count} companies were already being read from other links.',
      },
    },
  },
  /** #164: Report a problem (the header's button and its dialog). */
  reportProblem: {
    open: 'Report a problem',
    title: 'Report a problem',
    description: 'Tell us what went wrong. We read every report.',
    what: 'What happened?',
    whatHint: 'What you did, what you expected, and what happened instead.',
    whatRequired: 'Say what happened, so we know what to look for.',
    attached: 'Sent with it, so we can find what happened',
    attachedPage: 'This page: {path}',
    attachedVersion: 'App version: {version}',
    attachedBrowser: 'Your browser: {browser}',
    attachedRequests: {
      one: 'Your last request to JobDeputy (its ID only)',
      other: 'Your last {count} requests to JobDeputy (their IDs only)',
    },
    attachedNoRequests: 'No requests to JobDeputy yet',
    attachedErrors: {
      one: 'A recent error in the app, as it reads',
      other: '{count} recent errors in the app, as they read',
    },
    attachedPrivacy: 'Never your answers, résumés, or email.',
    send: 'Send report',
    sending: 'Sending',
    cancel: 'Cancel',
    close: 'Close',
    sent: 'Thanks. Your report is sent, and we’ll look into it.',
    daily: 'You’ve sent today’s {count} reports. You can send another from {time}.',
    /** 400: the report wasn't accepted as it is. */
    invalid:
      'This report wasn’t accepted. Try sending it again; if it’s refused again, the fault is ours.',
    /** The answer was lost: it may have been sent. */
    unsure:
      'We couldn’t tell whether your report was sent. It may have been: send it again only if it matters, as it may arrive twice.',
  },
  /** #122: the Connect page: how to use JobDeputy from an AI assistant (MCP). */
  /** #324: the Admin page (admins only): the private beta's invites. */
  adminPage: {
    eyebrow: 'Admin',
    title: 'Private beta invites',
    intro:
      'Only invited email addresses can create an account while JobDeputy is in private beta. Invite someone and they get an email from admin@jobdeputy.com with the link.',
    inviteTitle: 'Invite someone',
    inviteLine: 'They can sign up with this address, or with Google if it’s a Google address.',
    email: 'Email address',
    emailHint: 'The address they’ll sign up with.',
    invite: 'Send invite',
    inviting: 'Inviting…',
    /** {email}: who was invited. */
    invited: 'Invited {email}. The email is on its way.',
    /** {email}: invited, but the email couldn't be sent. */
    invitedNoEmail:
      'Invited {email}, but the email couldn’t be sent. Send them the link yourself: {site}',
    listTitle: 'Invited',
    /** {count}: how many addresses are invited. */
    listLine:
      '{count} invited. Removing someone stops new sign-ups; an account they already made keeps working.',
    empty: 'No one is invited yet, so no one can sign up. Invite yourself first.',
    remove: 'Remove',
    /** {email}: whose invite the button removes. */
    removeLabel: 'Remove the invite for {email}',
    removing: 'Removing…',
    /** {email}: whose invite was removed. */
    removed: 'Removed the invite for {email}.',
    notAdmin: 'Only admins can see this page.',
    /** The stored list is at its size limit. */
    listFull: 'The invite list is full. Remove someone first.',
    failed: 'That didn’t work. Try again.',
    loading: 'Loading the invites',
    loadFailed: 'The invites didn’t load.',
    retry: 'Try again',
  },
  /** The Dashboard (/dashboard): where the app opens. */
  dashboardPage: {
    /** The Dashboard's hero: the website's panda film, held on what the deputy is doing now. */
    hero: {
      new: {
        speech: 'Hand me your résumé.',
        status: 'Ready',
        lead: 'Give me your résumé and a careers page. I find the jobs that fit, tailor your résumé for each company and fill in the forms. You click Submit.',
      },
      reading: {
        speech: 'Reading {site}…',
        status: 'Finding jobs',
        lead: 'I’m reading every job on the page and keeping the best 3 at each company. They land in Matches as I go.',
      },
      found: {
        speech: { one: 'Found a job that fits!', other: 'Found jobs that fit!' },
        status: 'Found jobs',
        lead: 'Next I tailor one résumé per company and score it the way an ATS would. 80 or more and it’s ready to send.',
      },
      tailored: {
        speech: { one: 'Tailored your résumé.', other: 'Tailored your résumés.' },
        status: 'Tailoring',
        lead: 'Have a look before you apply: every change I made is marked, and nothing goes out without you.',
      },
      ready: {
        speech: { one: 'One is ready to send.', other: 'Some are ready to send.' },
        status: 'Ready to apply',
        lead: 'Open each one and I fill in the form. You read it over and click Submit yourself.',
      },
      calm: {
        speech: 'All caught up.',
        status: 'On duty',
        lead: 'Everything I found is handled. Give me another careers page and I’ll keep going.',
      },
      actions: {
        matches: 'See matches',
        review: 'Review résumés',
        apply: 'Apply now',
        search: 'Find more jobs',
        applications: 'Your applications',
      },
      steps: {
        label: 'The hunt',
        find: 'Find',
        tailor: 'Tailor',
        apply: 'Apply',
        track: 'Track',
        done: 'done',
        now: 'now',
      },
    },
    /** The dashboard's results: what the deputy has done, as a funnel, then each company's. */
    results: {
      title: 'What your deputy did',
      sub: 'Every search so far, from pages read to applications sent.',
      tiles: {
        companies: { label: 'Companies read', hint: 'careers pages and lists' },
        read: { label: 'Jobs read', hint: 'every job on those pages' },
        kept: { label: 'Kept for you', hint: 'the best 3 at each company' },
        tailored: { label: 'Résumés tailored', hint: 'one per company' },
        ready: { label: 'Ready to send', hint: 'ATS score 80 or more' },
        applied: { label: 'Applied', hint: 'you clicked Submit' },
      },
      board: {
        title: 'Results by company',
        sub: 'The jobs your deputy kept, and where each company’s résumé stands.',
        jobs: { one: '1 job kept', other: '{count} jobs kept' },
        notTailored: 'Résumé not tailored yet',
        tailor: 'Tailor résumé',
        ats: 'ATS {score}',
        readyTag: 'Ready',
        belowTag: 'Needs a fix',
        applied: { one: '1 applied', other: '{count} applied' },
        open: 'Open in Matches',
        more: { one: '+1 more company', other: '+{count} more companies' },
      },
      log: { title: 'Your deputy’s log', sub: 'What he did, newest first.' },
      sent: {
        title: 'Applications sent',
        week: { none: 'None this week', some: '+{count} this week' },
        chart: 'Applications sent each week, last 8 weeks',
        bar: 'Week of {date}: {count} sent',
        weekCol: 'Week of',
        sentCol: 'Sent',
        empty: 'Nothing sent yet. When you apply, each week’s count shows here.',
        stagesTitle: 'Where they stand',
        stagesLabel: 'Applications by stage',
        stages: {
          applied: 'Waiting to hear',
          interviewing: 'Interviewing',
          offer: 'Offer',
          closed: 'Closed',
        },
        replies: 'Heard back from {rate}%',
        repliesNone: 'No replies yet',
      },
      progress: {
        title: 'Hunt progress',
        sub: 'How far each step of the hunt has got.',
        steps: {
          kept: { label: 'Jobs kept of jobs read', none: 'Run a search' },
          tailored: { label: 'Companies with a tailored résumé', none: 'Nothing kept yet' },
          sent: { label: 'Kept jobs you applied to', none: 'Nothing kept yet' },
          replies: { label: 'Applications that got a reply', none: 'Nothing sent yet' },
        },
        of: '{part} of {whole}',
      },
      workspace: {
        title: 'Your workspace',
        sub: 'Everything your deputy works with, and how each part stands.',
        cards: {
          search: {
            title: 'Search',
            some: { one: '1 search run', other: '{count} searches run' },
            none: 'No searches yet',
          },
          matches: {
            title: 'Matches',
            some: { one: '1 job kept', other: '{count} jobs kept' },
            none: 'No matches yet',
          },
          applications: {
            title: 'Applications',
            some: { one: '1 sent', other: '{count} sent' },
            none: 'None sent yet',
          },
          resumes: {
            title: 'Résumés',
            some: { one: '1 résumé', other: '{count} résumés' },
            none: 'Add your résumé',
          },
          profile: { title: 'Profile', done: 'Complete', none: 'Name, phone and location needed' },
          ai: { title: 'AI model', none: 'Not chosen yet' },
          assistants: { title: 'Assistants', line: 'Use JobDeputy from ChatGPT or Claude' },
          extension: { title: 'Browser extension', done: 'Installed', none: 'Not installed' },
        },
      },
    },
    /** The date over the greeting. */
    dated: 'Today, {date}',
    welcome: 'Welcome back, ',
    /** The pipeline's stages, and "+n this week" when there are some. */
    stats: {
      applications: 'Applications',
      awaiting: 'Awaiting response',
      interviewing: 'Interviewing',
      offer: 'Offers',
      closed: 'Closed',
      week: '+{count} this week',
    },
    /** A new person's Dashboard: set-up first. */
    fresh: {
      welcome: 'Welcome, ',
      lead: {
        one: 'Let’s get your deputy ready. 1 quick step.',
        other: 'Let’s get your deputy ready. {count} quick steps.',
      },
      note: 'Your matches and applications show here once you run your first search.',
      panda: {
        start: 'Let’s start with your résumé.',
        going: 'Nice, keep going.',
        done: 'All set. Give me a careers page.',
      },
    },
    /** An active person's Dashboard. */
    active: {
      caughtUp: 'All caught up. Your deputy is on it.',
      joined: '{matches} · {needs}',
      banner: { one: '1 setup step left', other: '{count} setup steps left' },
      finish: 'Finish setup',
      pipeline: 'Pipeline',
      pipelineLabel: 'Your applications by stage',
      applied: 'Applied',
      week: 'This week',
      needsNone: 'Nothing needs you right now.',
      waiting: 'New match waiting {days} days',
      seeAll: 'See all matches',
      weekdays: {
        long: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
        short: ['M', 'T', 'W', 'T', 'F', 'S', 'S'],
      },
    },
    /** The design's panels. */
    lead: 'Here’s your job search progress and what to focus on today.',
    tour: 'Take a tour',
    soon: 'Coming soon',
    viewAll: 'View all',
    todo: { title: 'To-do', empty: 'Nothing to do. Your deputy is on it.' },
    chart: {
      title: 'Application activity',
      sub: 'Applied each day, this week',
      label: 'Applications sent each day this week',
      empty: 'No applications this week yet.',
      found: 'Matches found',
      tailored: 'Tailored résumés',
      day: '{day}: {count}',
    },
    interviews: {
      title: 'Upcoming interviews',
      empty: 'No interviews yet. Move an application to Interviewing and it shows here.',
      stage: 'Interviewing',
    },
    email: {
      title: 'Email monitoring',
      empty:
        'Soon your deputy can watch your inbox for replies and interview invites. Nothing is read today.',
    },
    insight: {
      title: 'Quick insight',
      up: 'You applied to {pct}% more jobs than last week.',
      down: 'You applied to {pct}% fewer jobs than last week.',
      same: 'You applied to as many jobs as last week.',
      first: 'Your first applications are this week.',
      empty: 'Apply to a few jobs and your weekly trend shows here.',
      label: 'Applications each day, the last 14 days',
    },
    /** Needs you, as a to-do list: each item's due chip. */
    due: { today: 'Today', tomorrow: 'Tomorrow' },
    activity: {
      title: 'Recent activity',
      empty: 'Nothing yet. Your deputy’s work shows here as it happens.',
      read: 'Read {site}: {found} jobs, {kept} kept',
      readList: 'Read a list from {site}',
      failed: 'Couldn’t read {site}',
      reading: 'Reading {site}',
      applied: 'Marked applied: {title}',
      moved: 'Moved to {stage}: {title}',
      ago: {
        now: 'Just now',
        minutes: '{count} min ago',
        hours: '{count} h ago',
        days: '{count} d ago',
      },
    },
    greeting: {
      morning: 'Good morning, ',
      afternoon: 'Good afternoon, ',
      evening: 'Good evening, ',
    },
    /** When the profile has no name yet. */
    anonymous: 'there',
    summary: {
      both: '{matches} and {needs}.',
      matches: '{matches}.',
      needs: '{needs}.',
      none: 'Nothing new right now. Your deputy is on it.',
      matchesOne: '1 new match',
      matchesOther: '{count} new matches',
      needsOne: '1 thing needs you',
      needsOther: '{count} things need you',
    },
    needs: {
      title: 'Needs you',
      empty: 'Nothing needs you. Your deputy is on it.',
      tailored: 'Tailored résumé ready',
      review: 'Review',
      /** Read out after the button: which job. */
      reviewFor: 'Review the tailored résumé for {title} at {company}',
    },
    newMatches: {
      title: 'New matches',
      all: 'See all matches',
      empty: 'No matches yet. Give your deputy a careers page in Search.',
      search: 'Go to Search',
    },
    applications: {
      title: 'Applications',
      all: 'See all',
      stages: {
        applied: 'Applied',
        interviewing: 'Interviewing',
        offer: 'Offer',
        closed: 'Closed',
      },
    },
    setup: {
      title: 'Get set up',
      progress: '{done} of {total} ready',
      resume: 'Add your résumé',
      profile: 'Complete your profile',
      ai: 'Choose your AI model',
      search: 'Run your first search',
      extension: 'Install the browser extension',
      done: 'Done',
    },
  },
  /** The browser extension's page (/settings/extension). */
  extensionPage: {
    eyebrow: 'Settings',
    title: 'Fill in applications for you.',
    intro: 'The extension fills in job forms from your JobDeputy data. You review every field.',
    status: {
      ready: 'Installed',
      missing: 'Not installed',
      unsupported: 'Coming soon',
      checking: 'Checking…',
    },
    statusLabel: 'Extension',
    add: 'Add to Chrome',
    soon: 'The extension isn’t in the Chrome Web Store yet. It’s coming soon.',
    readyLine:
      'It’s installed and signed in. Open a job’s form on a supported site and ask it to fill in.',
    sitesTitle: 'Works on',
    sites: ['Greenhouse', 'Lever', 'Ashby'],
    trust: 'You review every field. Nothing is sent without your click.',
  },
  connectPage: {
    eyebrow: 'Settings',
    title: 'Your AI assistants.',
    intro:
      'Do your job search from the AI app you already talk to. It asks you before each change, and never takes your AI key.',
    loading: 'Loading how to connect',
    unavailable: 'Connecting an assistant isn’t available here yet.',
    loadFailed: 'How to connect didn’t load.',
    retry: 'Try again',
    copy: 'Copy',
    copied: 'Copied',
    copyFailed: 'Your browser didn’t allow copying. Select the text and copy it instead.',
    /** Read out once copied: "Server address copied." */
    copiedWhat: '{what} copied.',
    address: 'Server address',
    clientId: 'OAuth Client ID',
    command: 'Command',
    /** Read after a link that leaves for another site (Add to Claude). */
    newTab: '(opens in a new tab)',
    claude: {
      title: 'Claude.',
      line: 'On the web, desktop and mobile apps.',
      /** #849: the same card on the AI assistants page, where it leads. */
      leadTitle: 'Use JobDeputy from Claude.',
      leadLine: 'Ask Claude to find jobs, tailor your résumé and track your applications.',
      /** Under the steps there: nothing is allowed yet (decision 0027). */
      allowLine:
        'Claude can do nothing until you allow it: the first time it needs something, it sends you a link.',
      /** The closed part that holds the address to paste. */
      manual: 'Add it yourself',
      manualLine:
        'In Claude, open Settings, then Connectors, choose Add custom connector, and paste this server address.',
      /** Where Claude must be given a client ID (#582: a stack whose pool admits no document). */
      steps: [
        'In Claude, open Settings, then Connectors, and choose Add custom connector.',
        'Name it JobDeputy, and paste this server address:',
        'Open Advanced settings, and paste this OAuth Client ID:',
        'Choose Add, then Connect, and sign in to JobDeputy.',
      ],
      /**
       * #582: Claude signs in by itself (its own client document), so there is nothing to paste.
       * The button opens Claude's own Add custom connector dialog, filled in.
       */
      add: 'Add to Claude',
      addSteps: [
        'Choose Add to Claude. Claude opens with JobDeputy and its address filled in.',
        'In Claude, choose Add, then Connect, and sign in to JobDeputy.',
      ],
      byHand:
        'Or add it yourself: in Claude, open Settings, then Connectors, choose Add custom connector, and paste this server address.',
    },
    /** #849: every other way to connect, closed until it is opened. */
    another: {
      title: 'Another app.',
      line: 'Claude Code, VS Code, OpenAI Codex, Cursor, Gemini CLI and other apps.',
    },
    claudeCode: {
      title: 'Claude Code.',
      /** `claude mcp login` opens the browser from the terminal; `/mcp` does the same inside. */
      line: 'In your terminal, run this once. Then sign in: run claude mcp login jobdeputy, or type /mcp inside Claude Code.',
      unavailable: 'Connecting Claude Code isn’t available here yet.',
      /** #582: the address alone needs a Claude Code that sends its own client document. */
      older:
        'If sign-in fails, update Claude Code and try again. If you can’t update, run claude mcp remove jobdeputy, then this command instead.',
      olderCommand: 'Command for older versions',
    },
    chatgpt: {
      title: 'ChatGPT.',
      line: 'Coming soon.',
    },
    /** #246: any other MCP app (Cursor, VS Code and others), through one shared client. */
    otherApps: {
      title: 'Other apps.',
      line: 'Cursor, VS Code, Gemini CLI and other MCP apps: add a remote server with this address and OAuth Client ID.',
      /**
       * #582, #586: apps that sign in by themselves (their own client document). {apps} is one
       * of `apps` or several joined with `and`.
       */
      lineAddressOnly:
        '{apps} needs only the address. Cursor, Gemini CLI and other MCP apps: add a remote server with this address and OAuth Client ID.',
      lineAddressOnlyMany:
        '{apps} need only the address. Cursor, Gemini CLI and other MCP apps: add a remote server with this address and OAuth Client ID.',
      apps: { vsCode: 'VS Code', codex: 'Codex' },
      /** "VS Code and Codex": {most} is all but the last, joined with commas. */
      and: '{most} and {last}',
      shared:
        'They share one connection, with lower limits than Claude’s, so allowing one allows them all. Disconnect it here at any time.',
    },
    /** #238: the assistants the person has allowed, and what each may do. */
    agents: {
      title: 'Connected assistants.',
      line: 'What each assistant may do for you. Change it, or disconnect it, at any time.',
      loading: 'Loading your assistants',
      loadFailed: 'Your assistants didn’t load.',
      /** "Last used Dec 3, 2026" */
      lastUsed: 'Last used {date}',
      /** "Disconnects if unused by Mar 3, 2027" */
      expiresOn: 'Disconnects if unused by {date}',
      expired: 'Disconnected after 90 days unused. Connect it again from the assistant.',
      mayLabel: 'What {name} may do',
      /** #849: the three plain choices, each with what it holds (from `can`), then one by one. */
      levels: {
        look: { title: 'Look only', line: 'See {list}.' },
        prepare: {
          title: 'Look and prepare drafts',
          line: 'All of “Look only”, plus: {list}.',
        },
        record: {
          title: 'Also record applications',
          line: 'All of “Look and prepare drafts”, plus: {list}.',
        },
      },
      /** Each permission inside a choice's line, in the words of `agentScopes`. */
      can: {
        'profile:read': 'your profile and search settings',
        'jobs:read': 'your jobs and searches',
        'search:run': 'run new job searches',
        'ratings:write': 'rate jobs for you',
        'documents:read': 'your résumés and tailored versions',
        'drafts:write': 'save answer, résumé and cover letter drafts',
        'skills:write': 'add skills to your profile',
        'preferences:write': 'save your target roles and search settings',
        'applications:read': 'your applications',
        'applications:write': 'record and update your applications',
      },
      oneByOne: 'Choose one by one',
      oneByOneLine: 'Tick each of the {total} permissions yourself.',
      /** What is ticked is none of the three choices. */
      custom: 'Custom: {count} of {total} permissions.',
      save: 'Save changes',
      saving: 'Saving',
      saved: 'Saved.',
      disconnect: 'Disconnect',
      disconnecting: 'Disconnecting',
      disconnected: '{name} disconnected.',
      /** #246: under a shared grant (other MCP apps). */
      shared:
        'Shared by every other MCP app (Cursor, VS Code and others): disconnecting it disconnects them all.',
      atLeastOne: 'Leave at least one ticked, or disconnect it.',
      changed: 'This changed somewhere else. It now shows what is saved.',
      failed: 'That didn’t save. Try again.',
      /**
       * #248 (decision 0028): auto-apply, an assistant applying without asking each time. Unlocked
       * by 10 clean applications in a row; only the person turns it on, here.
       */
      autoApply: {
        title: 'Auto-apply',
        /** #849: its one line on the card, and the button that opens the rest. */
        summary: {
          ineligible: 'Not available for {name}.',
          locked: 'Locked: {count} of {needed} clean applications.',
          available: 'Off. You can turn it on.',
          on: 'On since {date}.',
          paused: 'Paused. {reason}',
        },
        open: 'Auto-apply settings',
        sheetTitle: 'Auto-apply for {name}.',
        close: 'Close',
        /** A local or shared assistant: never. */
        ineligible:
          '{name} can’t apply for you on its own: it signs in on this computer, or is shared by many apps. It can still help you apply.',
        lockedLine:
          'Once {name} has helped you send 10 applications in a row exactly as it prepared them, at 10 different companies over at least 3 days, you can let it apply without asking each time.',
        /** "3 of 10 clean applications" */
        progress: '{count} of {needed} clean applications',
        waitingForDays: 'All 10 are in. They need to span at least 3 days: keep going.',
        /** Why the streak started again, by the API's reason. */
        resetReasons: {
          no_packet: 'The count started again: an application was recorded without its packet.',
          other_grant:
            'The count started again: an application was recorded with another assistant’s packet.',
          draft_changed:
            'The count started again: an application went with a different résumé or cover letter than the one prepared.',
          draft_not_ready:
            'The count started again: a résumé or cover letter wasn’t ready when the application was prepared.',
          answers_changed:
            'The count started again: your answers changed between preparing and sending an application.',
          too_soon:
            'The count started again: an application was recorded too soon after it was prepared to have been checked.',
          person_edited: 'The count started again: you edited your answers or a tailored résumé.',
        },
        availableLine:
          '{name} sent 10 applications in a row exactly as it prepared them. You can let it apply without asking each time.',
        turnOn: 'Turn on auto-apply',
        onLine:
          'On since {date}. {name} may send applications that pass every check without asking you first.',
        turnOff: 'Turn off',
        turningOff: 'Turning off',
        turnedOff: 'Auto-apply is off.',
        turnedOn: 'Auto-apply is on for {name}.',
        pausedLine: 'Paused. {reason} Turn it on again when you’re ready.',
        pausedReasons: {
          scopes_cut: 'You changed what it may do.',
          agent_failure: 'It reported a problem with an application.',
          auto_undone: 'You undid an application it sent.',
          reservation_expired: 'It didn’t record an application within the hour it had.',
          late_record: 'It recorded an application after its hour was up.',
          auto_mismatch: 'It used an application’s ID for another job.',
        },
        turnOnAgain: 'Turn on again',
        confirm: {
          eyebrow: 'Auto-apply',
          title: 'Let {name} apply for you?',
          description:
            '{name} may send applications without asking you first, only when each one passes every check, and at most 5 a day. JobDeputy can’t stop an assistant that ignores these rules; you can turn this off at any time. These 10 unlocked it:',
          /** "Engineer at Acme, Dec 3, 2026" */
          application: '{title} at {company}, {date}',
          applicationNoCompany: '{title}, {date}',
          turnOn: 'Turn on',
          turningOn: 'Turning on',
          keep: 'Not now',
        },
        reauth: 'For your security, sign in again to turn this on. You come back here afterwards.',
        signInAgain: 'Sign in again',
        locked: 'This isn’t unlocked any more. It now shows what is saved.',
        /** #249: what it may apply to on its own. */
        rules: {
          title: 'What it may apply to',
          line: 'Only jobs that pass all of these, with every question answered from your saved answers and a résumé you approved.',
          minScore: 'Lowest match score',
          minScoreHint: '{min} or higher.',
          minScoreError: 'Enter a whole number from {min} to 100.',
          dailyCap: 'Most a day',
          dailyCapHint: 'From 1 to {max}.',
          dailyCapError: 'Enter a whole number from 1 to {max}.',
          roles: 'Roles',
          rolesHint: 'Words the job title must contain, separated by commas. Empty: any role.',
          companies: 'Companies',
          locations: 'Locations',
          listHint: 'Separated by commas. Empty: any.',
          listError: 'At most {max}, each under 100 characters.',
          save: 'Save rules',
          saving: 'Saving',
          saved: 'Saved what {name} may apply to.',
        },
      },
    },
    examples: {
      title: 'Then ask, in your own words:',
      /** Each one, quoted. */
      quoted: '“{item}”',
      items: [
        'Find me jobs at this careers page: …',
        'Tailor my résumé for Acme.',
        'Where do I stand with my job search?',
      ],
    },
  },
  /**
   * #238 (decision 0027): the consent page (`/connect`), where a person allows an assistant. Its
   * link comes from JobDeputy (in the assistant's refusal), never from the assistant itself.
   */
  consentPage: {
    eyebrow: 'AI assistants',
    /** "Allow Claude to use JobDeputy for you?" */
    title: 'Allow {name} to use JobDeputy for you?',
    /** "Signed in as ada@example.com" */
    signedInAs: 'Signed in as {email}',
    intro:
      'Tick what it may do. It asks you before each change, and you can disconnect it at any time.',
    /** "Claude signs in through claude.ai." (#243) */
    signsInThrough: 'Signs in through {where}.',
    /** #246: a shared grant (other MCP apps): one yes for all of them. */
    shared:
      'This one connection is shared: allowing it allows every other MCP app (Cursor, VS Code and others), not just the one you came from. Disconnect it at any time in Settings, then AI assistants.',
    loading: 'Loading what it asks for',
    loadFailed: 'This didn’t load.',
    retry: 'Try again',
    scopesLabel: 'What {name} may do',
    /** Beside a scope the assistant already has. */
    already: 'Already allowed',
    allow: 'Allow',
    allowing: 'Allowing',
    cancel: 'Cancel',
    noneTicked: 'Tick at least one, or cancel.',
    /** After allowing. */
    doneTitle: '{name} can use JobDeputy.',
    doneLine: 'Go back to {name} and ask again.',
    cancelledTitle: 'Nothing was allowed.',
    cancelledLine: 'You can close this page.',
    manage: 'See your connected assistants',
    /** The LLD's wording (0027): a link made for another account. Nothing is granted. */
    wrongAccountTitle: 'This is a different account.',
    wrongAccount:
      'You’re signed in as a different account from the one {name} connected. Sign out, then sign in as that account.',
    badLinkTitle: 'This link isn’t complete.',
    badLink: 'Ask your assistant to connect again.',
    changed: 'This changed somewhere else. Check what is allowed, then try again.',
    failed: 'That didn’t work. Try again.',
  },
  /** #238: the words for each thing an assistant may do (one per scope in @jobdeputy/shared/grants). */
  agentScopes: {
    'profile:read': 'See your profile and search settings',
    'jobs:read': 'See your jobs and searches',
    'search:run': 'Run new job searches',
    'ratings:write': 'Rate jobs for you',
    'documents:read': 'See your résumés and tailored versions',
    'drafts:write': 'Save answer, résumé and cover letter drafts',
    'skills:write': 'Add skills to your profile',
    'preferences:write': 'Save your target roles and search settings',
    'applications:read': 'See your applications',
    'applications:write': 'Record and update your applications',
  },
  /**
   * #197, #848: Your own AI key (the round 7 prototype's ai-preview: Settings, AI & credits).
   * #122: the MCP server's get_ai_key_link quotes its labels in its steps ("Use your own key",
   * "Keys you own", "Add key", "Ready", "Your AI model"; apps/api/src/mcp.ts): change them there
   * too.
   */
  aiPage: {
    eyebrow: 'Settings',
    title: 'Your own AI key',
    intro:
      'You don’t need one: JobDeputy’s own AI does the work for you, free within your plan, with nothing to set up.',
    /** The closed part that holds the choice and the keys. */
    own: {
      title: 'Use your own key',
      line: 'Add an OpenAI or Anthropic key, and choose which AI works for you.',
    },
    loading: 'Loading your AI settings',
    loadFailed: 'Your AI settings didn’t load.',
    retry: 'Try again',
    choice: {
      title: 'Your AI model.',
      line: 'New work uses it. Work already running finishes on what it started with.',
      legend: 'Every search, tailored résumé, cover letter and drafted answer uses',
      openai: 'Your OpenAI key',
      anthropic: 'Your Anthropic key',
      platform: 'JobDeputy’s free model',
      platformNote: 'Free, within your plan’s monthly limits',
      none: 'Without AI',
      noneNote: 'Searches keep jobs by keywords; tailoring needs a model',
      /** A key option's state. */
      ready: 'Ready',
      checking: 'Being checked',
      notConnected: 'Not connected',
      /** A key option with no key saved: where to add one. */
      addBelow: 'Not connected · add a key below',
      notWorking: 'Doesn’t work',
      /** A check that didn't finish: the key may well work; check it again. */
      stalled: 'Check didn’t finish',
      /** Read out, and shown, once saved: "Saved. Your deputy now uses your OpenAI key." */
      saved: 'Saved. Your deputy now uses {source}.',
      /** Each source as `saved` names it, mid-sentence. */
      savedNames: {
        openai: 'your OpenAI key',
        anthropic: 'your Anthropic key',
        platform: 'JobDeputy’s free model',
        none: 'keywords, without AI',
      },
      changed: 'This was changed elsewhere. It shows what is saved now: choose again.',
      notUsable: 'That key doesn’t work. Check it or replace it first.',
    },
    keys: {
      title: 'Keys you own.',
      line: 'Stored encrypted. Only the last 4 characters are ever shown.',
      label: 'Your keys',
      names: { openai: 'OpenAI', anthropic: 'Anthropic' },
      /** Each provider's mark on its card (the prototype's initials). */
      badges: { openai: 'OA', anthropic: 'AN' },
      optional: 'Optional',
      ending: 'Ending {last4}',
      checkedOn: 'checked {date}',
      checkingNow: 'Being checked now',
      /** A check that didn't finish in its time (the worker failed): it can be asked again. */
      checkStalled: 'The check didn’t finish. Check it again.',
      /** Why a key doesn't work (AiKeyError), in the site's voice. */
      reasons: {
        rejected: 'The provider rejected this key. Check it, or create a new one.',
        'model-not-found':
          'This key can’t use that model: the key has no access to it, its name is wrong, or the provider has retired it.',
        'no-credit': 'This key has no credit or quota left with the provider.',
        'model-refused': 'The provider refused a test request with this model.',
        'check-failed':
          'We couldn’t reach the provider to check this key. Check it again in a while.',
      },
      model: 'Model {model}',
      add: 'Add key',
      replace: 'Replace key',
      check: 'Check again',
      checkPending: 'Checking',
      remove: 'Remove',
      /** After each action's name, for a screen reader only: "Replace key for OpenAI". */
      forProvider: 'for {provider}',
      checkSent: 'Your {provider} key is being checked.',
      removed: 'Your {provider} key is removed.',
      removedDefault:
        'Your {provider} key is removed. Your deputy now uses JobDeputy’s free model.',
      form: {
        titleAdd: 'Add your {provider} key',
        titleReplace: 'Replace your {provider} key',
        key: 'API key',
        keyHint: 'Starts with {prefix}. Saved encrypted; it is never shown again.',
        model: 'Model',
        modelHint: 'As {provider} writes it. We recommend {model}.',
        consent:
          'Send my job data and profile, including my whole résumé and what I write about my jobs (to tailor it), to {provider} with this key. It leaves JobDeputy’s Region.',
        /** #857: the same, where the site has the in-app chat: what the chat sends too. */
        consentWithChat:
          'Send my job data and profile, including my whole résumé and what I write about my jobs (to tailor it), and my chat messages and applications (to answer them), to {provider} with this key. It leaves JobDeputy’s Region.',
        consentRequired: 'Tick this to save the key: your data goes to {provider} with it.',
        /** Why the key or model typed won't be taken, before anything is sent. */
        keyMissing: 'Paste your {provider} key.',
        keyLength: 'A key is 20 to 300 characters long. Paste it whole.',
        keyCharacters: 'A key has only letters, digits, - and _. Paste it without spaces.',
        keyPrefix: '{provider} keys start with {prefix}.',
        keyIsAnthropic:
          'This is an Anthropic key (it starts with sk-ant-). Add it under Anthropic.',
        modelFormat: 'Write the model as {provider} names it, such as {model}.',
        save: 'Save key',
        saving: 'Saving',
        cancel: 'Cancel',
        saved: 'Your {provider} key is saved and being checked.',
      },
      /** #857: on a key the in-app chat may use (the chat itself asks for it). */
      chat: {
        line: 'The chat may use this key.',
        stop: 'Stop using it for the chat',
        stopping: 'Saving',
        stopped: 'The chat no longer uses your {provider} key.',
      },
      /** #1213: the same for interview practice, which asks for it on its own page. */
      practice: {
        line: 'Interview prep may use this key.',
        stop: 'Stop using it for interview prep',
        stopping: 'Saving',
        stopped: 'Interview prep no longer uses your {provider} key.',
      },
      confirm: {
        eyebrow: 'Remove key',
        title: 'Remove your {provider} key?',
        description:
          'Your deputy deletes the encrypted key. If it runs on this key, it switches to JobDeputy’s free model. You can add a key again at any time.',
        confirm: 'Remove key',
        pending: 'Removing',
        keep: 'Keep key',
      },
      /** 429 key-check-limit-reached. */
      checkLimit: 'You can save or check keys {count} times a day. You can again from {time}.',
      /** 400: the API refused the key as it was sent. */
      keyRefused: 'This key wasn’t accepted: {reason}',
    },
  },
  /** The Résumés page: the files the deputy tailors from (#33). */
  resumesPage: {
    /** #124: a ready résumé's Edit: the sections tailoring reads from it. */
    edit: {
      open: 'Edit',
      title: 'Edit {title}',
      line: 'Your changes go into new tailored résumés. The ones already made or sent stay as they are, and so does your original file.',
      loading: 'Loading your résumé',
      loadFailed: 'Your résumé didn’t load.',
      retry: 'Try again',
      close: 'Close',
      save: 'Save changes',
      /** 409 not_structured: never tailored yet, so there are no sections to edit. */
      notYet: 'Tailor a résumé once first: that reads this one into sections you can edit here.',
      /** 409 structured_changed: saved in another tab meanwhile. */
      changed:
        'This résumé was changed elsewhere. Close this and open Edit again to see it: what you typed here isn’t kept.',
      /** Read out once saved. */
      saved:
        'Your changes to {title} are saved. New tailored résumés are made from them. The ones already made stay as they are.',
      /** #1039: the person's own facts, only in this editor (a tailored version keeps its own). */
      facts: {
        contact: 'Contact details',
        name: 'Name',
        email: 'Email',
        phone: 'Phone',
        phoneHint: 'With its area or country code.',
        location: 'Location',
        locationHint: 'A city is enough.',
        link: 'Link {n}',
        linkHint: 'A web address, like linkedin.com/in/your-name.',
        addLink: 'Add a link',
        remove: 'Remove',
        removeLink: 'Remove link {n}',
        /** Read out with a job's two dates. */
        datesOf: 'Dates of {entry}',
        start: 'Start date',
        startHint: 'A month and year, like Mar 2021.',
        end: 'End date',
        endHint: 'If you still work there, write Present.',
        projectLink: 'Link for {entry}',
        /** The API takes no résumé without one. */
        nameNeeded: 'Write your name: a résumé can’t be saved without one.',
        /** What would read better, by the check's rules. Help only: it never stops a save. */
        help: {
          'contact-email-invalid':
            'This doesn’t look like one full email address, like name@example.com.',
          'contact-phone-unclear': 'This looks too short. Part of the number may be missing.',
          'link-invalid': 'This doesn’t look like a web address, like linkedin.com/in/your-name.',
          'date-unclear':
            'This can be read in more than one way. A month and a full year, like Mar 2021, is clearer.',
          'date-in-future': 'This is in the future. Check the year.',
          'dates-reversed': 'This is before the start date. Check both.',
        },
        /** What is not edited here. */
        rest: 'Anything in your résumé that isn’t shown here stays as it is.',
      },
      /**
       * #1022, #1039: jobs and projects. A title counts as proof of skills when a résumé is
       * tailored, as one in the person's file does, so the form says what it is used for.
       */
      experience: {
        uses: 'Your deputy tailors résumés from what you write here, so it should be true. A job you add goes above the ones that started before it.',
        title: 'Job title',
        employer: 'Employer',
        employerHint: 'For freelance work, you can write Self-employed.',
        location: 'Job location',
        locationHint: 'You can leave this out.',
        /** The API takes no job without both, and no project without its name. */
        titleNeeded: 'A job needs its title: write it, or remove the job.',
        employerNeeded: 'A job needs its employer: write it, or remove the job.',
        add: 'Add a job',
        newEntry: 'New job {n}',
        removeEntry: 'Remove {entry}',
        projectName: 'Project name',
        projectNeeded: 'A project needs its name: write it, or remove the project.',
        addProject: 'Add a project',
        newProject: 'New project {n}',
      },
      /** #1022, #1039: education and certifications, which count as proof of skills too. */
      education: {
        education: 'Education',
        /** Said once for both. As a title: proof of a skill when a résumé is tailored. */
        uses: 'Your deputy tailors résumés from your degrees and certifications too, so they should be true.',
        school: 'School or university',
        schoolNeeded: 'Write the school’s name, or remove this entry.',
        degree: 'Degree',
        degreeHint: 'Such as BSc or Master of Arts. You can leave this out.',
        field: 'Field of study',
        fieldHint: 'Such as Geography. You can leave this out.',
        start: 'Start date',
        startHint: 'You can leave this out.',
        end: 'End date',
        endHint: 'The year is enough. Still studying? Write when you expect to finish.',
        /** What the résumé says under a school: honours, a thesis, courses. */
        detail: 'Detail {n} for {entry}',
        addDetail: 'Add a detail',
        addDetailTo: 'Add a detail to {entry}',
        removeDetail: 'Remove detail {n} from {entry}',
        add: 'Add a school',
        newEntry: 'New school {n}',
        certifications: 'Certifications',
        certificationName: 'Certification',
        certificationNeeded: 'A certification needs its name: write it, or remove the entry.',
        addCertification: 'Add a certification',
        newCertification: 'New certification {n}',
        issuer: 'Issued by',
        date: 'Date',
        dateHint: 'The year is enough.',
      },
    },
    /**
     * #1022: the check of the default résumé, by rules on its sections. Suggestions about a
     * person's own résumé: plain and specific, never a judgement of the person, and no score.
     */
    check: {
      title: 'Readiness',
      line: 'What to look at in {title}, your default résumé. This reads its words and dates, not how the file looks.',
      loading: 'Checking your résumé',
      loadFailed: 'Your résumé didn’t load, so it isn’t checked yet.',
      retry: 'Try again',
      /** 409 not_structured: no sections to check yet. */
      notYet:
        'The check needs this résumé read into sections first. Your deputy does that soon after you add a résumé, or else when it first tailors one for a job.',
      toJobs: 'Go to Jobs for you',
      /** The one line of counts, joined with commas: "2 things to fix, 5 to improve, 1 to note." */
      counts: {
        fix: { one: '{count} thing to fix', other: '{count} things to fix' },
        noFix: 'Nothing to fix',
        improve: { one: '{count} to improve', other: '{count} to improve' },
        note: { one: '{count} to note', other: '{count} to note' },
        line: '{parts}.',
      },
      clear: 'Nothing to fix. The check found nothing to change in this résumé.',
      groups: { fix: 'To fix', improve: 'Could be better', note: 'Worth a look' },
      showMore: { one: 'Show {count} more', other: 'Show {count} more' },
      showLess: 'Show fewer',
      /** More were found than the list holds. */
      beyond: {
        one: '{count} more isn’t listed. It shows here once some of these are cleared.',
        other: '{count} more aren’t listed. They show here once some of these are cleared.',
      },
      /** What opens the editor at the place; `{of}` is read out after it, not shown. */
      open: {
        summary: 'Edit summary',
        skills: 'Edit skills',
        points: 'Edit points',
        point: 'Edit point {n}',
        resume: 'Edit résumé',
        of: 'under {place}',
        contact: 'Edit contact details',
        /** Read out after it: which of them the editor opens at. */
        contactField: {
          name: 'at your name',
          email: 'at your email',
          phone: 'at your phone number',
          location: 'at your location',
          links: 'at your links',
        },
        dates: 'Edit dates',
        link: 'Edit link',
        ofEntry: 'of {place}',
        education: 'Edit education',
        forEntry: 'for {place}',
        experience: 'Edit experience',
        /** A gap: before the later of its two jobs. */
        before: 'before {place}',
      },
      /** A finding's place, in the résumé's own words. */
      place: {
        job: '{title} at {employer}',
        school: '{degree} at {school}',
        contact: 'your contact details',
        summary: 'Your summary',
        point: 'Point {n} under {place}',
        more: '{count} more',
      },
      dates: { start: 'start', end: 'end' },
      /** An entry with an end date and no start date (`experience-dates-partial` is the other). */
      noStart: '{place} has an end date but no start date.',
      /** `bullets-without-number` when it is every one of several. */
      noNumbers:
        'None of the {of} points under {place} has a number in it. Where you know one, it shows the size of the work.',
      /** One sentence or two for every finding (`RESUME_FINDINGS`): what, and where. */
      findings: {
        'resume-empty': 'No words were found in this résumé.',
        'contact-name-missing': 'Your name isn’t in your contact details.',
        'contact-email-missing': 'Your contact details have no email address.',
        'contact-email-invalid':
          '“{value}” in your contact details doesn’t look like one full email address.',
        'contact-phone-missing': 'Your contact details have no phone number.',
        'link-invalid': 'The link “{value}” in {place} doesn’t look like a web address.',
        'skills-empty': 'There is no skills section. Many employers search for skills by name.',
        'experience-dates-missing': '{place} has no dates.',
        'dates-reversed': '{place} ends before it starts. Check both dates.',
        'contact-phone-unclear':
          'The phone number “{value}” looks too short. Part of it may be missing.',
        'contact-location-missing':
          'Your contact details don’t say where you are. A city is enough.',
        'summary-missing':
          'There is no summary. Two or three lines at the top say what you do at a glance.',
        'summary-long':
          'Your summary is {words} words long. Up to {limit} is easier to read at a glance.',
        'skills-not-listed': {
          one: 'Your points mention {names}, but your skills section doesn’t list it.',
          other: 'Your points mention {names}, but your skills section doesn’t list them.',
        },
        'experience-empty':
          'There are no jobs listed. Internships, freelance and volunteer work count too.',
        'experience-dates-partial':
          '{place} has a start date but no end date. If you still work there, write “Present”.',
        'date-unclear':
          'The {which} date of {place}, “{value}”, can be read in more than one way. A month and a full year, such as Mar 2021, is clearer.',
        'date-in-future':
          'The {which} date of {place}, “{value}”, is in the future. Check the year.',
        'bullets-missing': '{place} has no points yet. Add one or two about what you did.',
        'bullets-many': '{place} has {count} points. Up to {limit} lets your best ones stand out.',
        'bullets-without-number': {
          one: 'The only point under {place} has no number in it. If you know one, it shows the size of the work.',
          other:
            '{count} of the {of} points under {place} have no number in them. Where you know one, it shows the size of the work.',
        },
        'bullets-repeated-opening':
          '{count} points under {place} start with “{phrase}”. Different first words read better.',
        'bullet-long': '{where} is {words} words long. Up to {limit} is easier to read.',
        'bullet-weak-opening':
          '{where} starts with “{phrase}”. Starting with what you did yourself is clearer, such as “Built” or “Wrote”.',
        'first-person':
          '{where} uses a word such as “I” or “my”. A résumé is already about you, so you can leave it out.',
        cliche:
          '{where} says “{phrase}”. Many résumés do, so an example of it tells a reader more.',
        'length-short': {
          one: 'This résumé has {words} word in all. Most have at least {limit}: say more about what you did.',
          other:
            'This résumé has {words} words in all. Most have at least {limit}: say more about what you did.',
        },
        'length-long':
          'This résumé has {words} words in all. Up to {limit} is easier to read: keep what matters most for the jobs you want.',
        'contact-links-missing':
          'Your contact details have no links. A profile or portfolio lets a reader see more, if you have one.',
        'skills-not-shown': {
          one: 'Your skills section lists {names}, but no job or project mentions it.',
          other: 'Your skills section lists {names}, but no job or project mentions them.',
        },
        'employment-gap':
          'There are {count} months between {other} and {place}. If you did something then, such as freelance work or study, you can add it. It’s fine as it is, too.',
        'employment-overlap':
          '{other} and {place} overlap by {count} months. That’s fine if you held both; if not, check the dates.',
        'education-empty': 'No education is listed. That’s fine if you left it out on purpose.',
        'education-dates-missing':
          '{place} has no date. Many people leave it out, and that’s fine.',
      },
    },
    eyebrow: 'Résumés',
    title: 'The résumés your deputy tailors from.',
    intro:
      'Your default, the drafts tailored from it, and how they look. Your originals never change.',
    /** #1022 (design preview): the page's parts, as links. */
    onThisPage: {
      name: 'On this page',
      library: 'Library',
      ownWords: 'Your own words',
      check: 'Readiness',
      designs: 'Templates',
    },
    /** #1267: in the same table, one row a company: the résumé tailored for it, and the jobs applied to with it. */
    companies: {
      loading: 'Loading the résumés for companies',
      loadFailed: 'The résumés for companies didn’t load.',
      /** Some were read, and the rest weren't. */
      restFailed: 'Some résumés for companies didn’t load.',
      retry: 'Try again',
      resume: 'Tailored résumé',
      letter: 'Cover letter',
      /** "86% match" */
      match: '{score}% match',
      /** The day the newest of its jobs was applied to: "Applied Dec 2". */
      applied: 'Applied {day}',
      /** Tailored, with no application of it to show. */
      tailored: 'Tailored {day}',
      /** None of the jobs it was made for is in Jobs for you now (closed, put aside, filtered out). */
      notListed: 'Its jobs aren’t in Jobs for you now.',
      /** Scored against skills only (an assistant's draft the person chose). */
      skillsMatch: 'Skills match: {score}%',
      /** Past the most the page shows. */
      newestOnly: 'Only the newest {count} companies are shown here.',
      /** Fewer companies shown at first. */
      more: 'Show all {count} companies',
      /** While some are still being read. */
      moreUncounted: 'Show all companies',
      fewer: 'Show fewer companies',
    },
    /** #1267: the card above the Library, until something is written or it is put away. */
    why: {
      title: 'Your own words make a better résumé',
      line: 'If an AI tool wrote your résumé, rewriting it again makes it sound even less like you. Tell your deputy what you really did, and it has real details to use for each company.',
      recommended: 'Recommended',
      write: {
        title: 'Write it here',
        line: 'Three short questions about a job. Rough notes are fine.',
        action: 'Write about my latest job',
      },
      upload: {
        title: 'Upload one you wrote',
        line: 'Have a résumé in your own words that you think is your best? It becomes your default, the one new résumés start from.',
        action: 'Upload my best résumé',
        full: 'Your library is full. Delete a résumé to make room for one you wrote.',
        /** Until it is ready. */
        checking:
          '{name} is being checked. It becomes your default once it’s ready, while this page is open or when you come back to it.',
        /** A scan or a picture: ready, but nothing in it can be read. */
        noText:
          'There are no words your deputy can read in this file, so it isn’t your default. Upload it as a PDF or DOCX with text you can select.',
      },
      noRush: 'No rush. Matches and tailoring already work with {resume}.',
      notNow: 'Not now',
    },
    /** #1267: what the person did in each job, which tailoring writes from first. */
    ownWords: {
      title: 'In your own words',
      line: 'Tell your deputy what you really did. New résumés are written from your words first, so they sound like you.',
      loading: 'Loading your jobs',
      loadFailed: 'Your own words didn’t load.',
      resumeFailed: 'The jobs on your résumé didn’t load.',
      retry: 'Try again',
      /** 409 not_structured: the default résumé has no sections yet. */
      notYet:
        'Your deputy hasn’t read this résumé into jobs yet. Tailor a résumé once, and its jobs show here.',
      none: 'Your default résumé has no jobs on it. Add one with Edit, and it shows here.',
      listName: 'Your jobs',
      yours: 'Your words',
      fromResume: 'From your résumé',
      /** Typed, and the sheet closed without Save. */
      unsaved: 'Not saved yet',
      notOnResume: 'Not used now: your default résumé doesn’t have this job.',
      write: 'Write it',
      edit: 'Edit',
      /** Read out with the button. */
      about: 'about {title}, {employer}',
      sheetLine: 'Rough notes are fine. Answer what you like.',
      showResume: 'See what your résumé says',
      hideResume: 'Hide what your résumé says',
      showExample: 'See an example',
      hideExample: 'Hide the example',
      example:
        '“I ran the front desk of a busy clinic, about 60 patients a day. I moved our paper bookings to a shared calendar, so we stopped double-booking.”',
      questions: {
        did: {
          label: 'What did you do, day to day?',
          hint: 'The work, the tools, who you worked with.',
        },
        proud: {
          label: 'What are you proud of?',
          hint: 'One thing you built, fixed or made easier.',
        },
        changed: {
          label: 'What changed because of you?',
          hint: 'Faster, cheaper, fewer mistakes. Add a number only if you know it.',
        },
      },
      promise:
        'Your deputy fixes the wording and is told to keep to your facts. Read each résumé before you send it, and leave out anything here you wouldn’t want an employer to know.',
      empty: 'Answer at least one question first.',
      tooLong: 'Keep this under {max} characters. It has {count} now.',
      full: 'You’ve written about {max} jobs, the most your deputy keeps. Delete the words for one to write about this one.',
      save: 'Save',
      saving: 'Saving…',
      close: 'Close',
      delete: 'Delete these words',
      deleteSure: 'Yes, delete them',
      deleting: 'Deleting…',
      sure: 'Delete what you wrote about this job? The résumés already made stay as they are.',
      keep: 'Keep them',
      saved: 'Saved. New résumés use your words about {employer}.',
      deleted: 'Your words about {employer} are deleted.',
      saveFailed: 'That didn’t save. Your words are still here: press Save to try again.',
      deleteFailed: 'That wasn’t deleted. Try again.',
      /** Saved in another tab meanwhile; the words saved now follow. */
      changed: 'These words were changed elsewhere. Save replaces what is saved now:',
      gone: 'These words were deleted elsewhere. Save keeps the ones here.',
      /** Two jobs with the same names and no dates to tell them apart. */
      twoAlike:
        'Two of your jobs look the same here. Give each its own start date with Edit in your Library, then write about them.',
      /** The key was saved before its agreement named these words. */
      oldKey:
        'Your {provider} key was added before you could write here, so your words aren’t sent to {provider}, and résumés made with that key don’t use them. To change that, add the key again and agree.',
      toKeys: 'Go to Your own AI key',
    },
    /** #1022 (design preview): how tailored résumés look, the six designs. */
    designs: {
      title: 'How your drafts look',
      line: 'Six designs, all readable by applicant tracking systems. Choose a name to see it.',
      listName: 'Résumé designs',
      score: 'ATS check {score}',
      close: 'Close',
      /** Under a design's page. */
      sample: 'A sample with a made-up person.',
      /** #1022: the choice isn't saved yet, so the page says so instead of promising it. */
      note: 'Coming soon: your drafts in the design you choose. Until then they all use one plain layout. The design changes the look only: your words, sections and facts stay the same.',
    },
    library: {
      title: 'Library',
      line: 'One is your default. Keep up to {max}.',
      /** #1267: once there are both kinds. */
      summary: '{count} résumés: {yours} you added, {companies} for companies.',
      show: {
        name: 'Show',
        /** Each with its number after it, once known: "All 4". */
        all: 'All',
        yours: 'Yours',
        companies: 'For companies',
      },
      columns: { resume: 'Résumé', use: 'Used for', date: 'Date', actions: 'Actions' },
      /** What one of the person's own is used for: the default, and any other. */
      useAll: 'Every company',
      useNone: 'Not in use',
      added: 'Added {day}',
      /** Beside the title: "3 of 10". */
      count: '{count} of {max}',
      countName: 'Résumés in your library',
      listName: 'Your résumés',
      default: 'Default',
      /** #1022 (design preview): under the default's name. */
      defaultLine: 'Every tailored résumé starts from this one.',
      /** The other résumés, under the default. */
      othersName: 'Your other résumés',
      /** A row's ⋯ menu: "More for First_Draft". */
      more: 'More for {title}',
      emptyTitle: 'No résumés yet',
      emptyLine: 'Add a résumé so your deputy has something to tailor from.',
    },
    /** The Library's upload zone, and the files on their way in. */
    upload: {
      dropTitle: 'Drop résumés here',
      /** #1022 (design preview): the slim row under the list once there is one. */
      addTitle: 'Add another résumé',
      dropMeta: 'PDF or DOCX, up to 5 MB each, kept in your United States home Region.',
      choose: 'Choose files',
      fullTitle: 'Your library is full',
      fullMeta: 'Delete a résumé to add another. Your deputy keeps up to {max}.',
      listName: 'Files you are adding',
      /** Each upload's progress bar. */
      uploading: 'Uploading {name}',
      /** Under the name of a file that wasn't added (why follows). */
      notAdded: 'Not added',
      noRoom: 'There’s no room for {name}. Your deputy keeps up to {max} résumés.',
      retry: 'Try again',
      dismiss: 'Dismiss',
      said: {
        full: 'Your library is full. Delete a résumé to add another.',
        failed: '{name} wasn’t added. {reason}',
        dismissed: '{name} dismissed.',
        unusable: '{name} couldn’t be used.',
      },
    },
    /** A row's actions; its résumé's name follows each, for screen readers. */
    makeDefault: 'Make default',
    makingDefault: 'Saving…',
    download: 'Download',
    downloading: 'Getting it…',
    rename: 'Rename',
    delete: 'Delete',
    deleting: 'Deleting…',
    /** Why a row's action didn't go through, under its name. */
    failed: {
      makeDefault: 'That didn’t change your default. Check your connection, then try again.',
      download: 'That didn’t download. Check your connection, then try again.',
      /** Résumés changed elsewhere meanwhile: the list is read again, and the person can try again. */
      changed: 'Your résumés changed elsewhere. Look again, then try again.',
      /** No longer ready (it was a download): read again, the row says why. */
      notReady: 'This résumé isn’t ready to download.',
    },
    renameSheet: {
      eyebrow: 'Library',
      title: 'Rename résumé',
      line: 'Change the name you see. The file stays exactly as it is.',
      label: 'Name',
      hint: 'Up to {max} characters.',
      empty: 'Enter a name.',
      save: 'Save name',
      saving: 'Saving…',
      cancel: 'Cancel',
      changed: 'This résumé changed elsewhere since you opened this. Save again to use your name.',
      failed: 'That didn’t save. Check your connection, then try again.',
    },
    confirm: {
      eyebrow: 'Library',
      title: 'Delete {name}?',
      /** The file is deleted for good; a default hands over to the newest ready résumé. */
      line: 'The file is deleted for good. This can’t be undone.',
      /** Deleting the default, with others kept (the newest ready one takes over), or the last. */
      handOver:
        'The file is deleted for good. This can’t be undone. Your newest ready résumé becomes your default.',
      noHandOver: 'The file is deleted for good. This can’t be undone.',
      confirm: 'Delete résumé',
      keep: 'Keep it',
    },
    said: {
      deleted: '{name} deleted.',
      newDefault: '{name} deleted. {next} is your default now.',
      noDefault: '{name} deleted. You have no default résumé now.',
      madeDefault: '{name} is your default now. Your deputy tailors from it.',
      renamed: 'Renamed {name} to {next}.',
      keptName: '{name} kept its name.',
      downloading: 'Downloading {name}.',
      gone: '{name} is gone. It was deleted elsewhere.',
    },
    deleteFailed: 'That didn’t delete. Check your connection, then try again.',
    loading: 'Loading your résumés',
    loadFailed: 'Your résumés didn’t load. Check your connection, then try again.',
    retry: 'Try again',
  },
  /** The Profile page: what the deputy knows about the person (#33). */
  profilePage: {
    /**
     * The overview at the top (the round 7 prototype's profile card): how much is filled in, and
     * the details to add, the ones forms need first.
     */
    overview: {
      required: 'Required details',
      optional: 'Optional details',
      filled: '{filled} of {total} filled',
      toAdd: 'Details to add',
      percent: 'Profile {percent}% complete',
      neededCount: {
        one: '1 detail needed to apply',
        other: '{count} details needed to apply',
      },
      readyToApply: 'Ready to apply',
      showMore: '{count} more',
      allAdded: 'Everything your deputy needs is here.',
      requiredTag: 'Required',
      optionalTag: 'Optional',
      showAll: 'Show all details to add',
      showFewer: 'Show fewer',
      onThisPage: 'On this page',
      missing: 'Required details to add',
      menuMissing: 'required details to add',
      /** Each detail: `short`, its name in a sentence ("Missing: a phone number"). */
      details: {
        name: {
          short: 'your name',
          add: 'Add your name',
          why: 'Every application starts with it.',
        },
        phone: {
          short: 'a phone number',
          add: 'Add a phone number',
          why: 'Most forms ask for one.',
        },
        city: { short: 'your city', add: 'Add your city', why: 'Your deputy finds jobs near you.' },
        roles: {
          short: 'a job title',
          add: 'Add a job title',
          why: 'Your deputy finds jobs by it.',
        },
        workAuthorization: {
          short: 'where you can work',
          add: 'Add where you can work',
          why: 'Every form asks, and your deputy never guesses.',
        },
        expectedPay: {
          short: 'your expected pay',
          add: 'Add expected pay',
          why: 'Most forms ask for it, and your deputy never guesses pay.',
        },
        preferredName: {
          short: 'a preferred name',
          add: 'Add a preferred name',
          why: 'What your deputy calls you in drafts.',
        },
        headline: {
          short: 'a headline',
          add: 'Add a headline',
          why: 'A one-line summary for your drafts.',
        },
        years: {
          short: 'your years of experience',
          add: 'Add years of experience',
          why: 'Helps rank jobs at your level.',
        },
        skills: {
          short: 'your skills',
          add: 'Add skills',
          why: 'Your deputy matches jobs on them.',
        },
        linkedin: { short: 'your LinkedIn', add: 'Add LinkedIn', why: 'Many forms ask for it.' },
        levels: {
          short: 'the levels you want',
          add: 'Add the levels you want',
          why: 'Leaves out jobs too junior or senior.',
        },
        workplace: {
          short: 'remote, hybrid or on-site',
          add: 'Add remote, hybrid or on-site',
          why: 'Leaves out jobs that won’t work for you.',
        },
        minPay: {
          short: 'a lowest pay',
          add: 'Add a lowest pay',
          why: 'Leaves out jobs that pay less.',
        },
        start: {
          short: 'when you can start',
          add: 'Add when you can start',
          why: 'Forms ask for a notice period or start date.',
        },
      },
    },
    /** #535: deleting the account, at the end of the page. */
    deleteAccount: {
      title: 'Delete account',
      line: 'Remove your account and everything your deputy keeps for you. This can’t be undone.',
      open: 'Delete account',
      sheetTitle: 'Delete your account?',
      sheetLine: 'Your account and everything in it is removed for good. You can’t undo this.',
      removes: [
        'Your profile, job preferences and application answers',
        'Your résumés and tailored versions',
        'Your jobs, applications and history',
        'Your AI keys and connected assistants',
      ],
      typeLabel: 'Type “delete my account” to confirm',
      /** The privacy policy's own times (its How do you delete your account?). */
      copies:
        'Copies in our encrypted backups are gone within 35 days, and service logs within 14 days.',
      typeHint: 'So it can’t happen by accident.',
      typeIt: 'Type “delete my account” to confirm.',
      confirm: 'Delete my account',
      pending: 'One moment',
      keep: 'Keep my account',
      failed: 'Your account couldn’t be deleted. Try again in a moment.',
      signInAgain: 'Sign in again',
      signInFailed: 'The sign-in page didn’t open. Try again in a moment.',
      verifyTitle: 'Check it’s you',
      verifyLine:
        'You signed in a while ago, so sign in once more. You’ll come straight back here to finish. Nothing is deleted yet.',
      readyTitle: 'Delete your account now?',
      readyLine:
        'You’re signed in again. This is the last step: your account and everything in it is removed for good.',
      deletingTitle: 'Your account is being deleted',
      deletingLine: 'We’re signing you out. Everything in it is being erased.',
    },
    eyebrow: 'Profile',
    title: 'What your deputy knows about you.',
    intro:
      'Your deputy uses this to find jobs that fit and to fill in applications. Nothing reaches an employer without you.',
    /**
     * #856: the person in a sentence or two, at the top. The words of its fixed patterns
     * (`components/profile/summary.ts`); `{at}` is `inPlaces`, or nothing.
     */
    summary: {
      label: 'In short',
      year: '1 year',
      years: '{years} years',
      experience: '{time} of experience',
      basedIn: 'Based in {place}',
      roles: 'Looking for {roles} roles {at}',
      levelsAndTitles: 'Looking for {level} roles {at}, as {title}',
      anyRoles: 'Looking for roles {at}',
      notLooking: 'Not looking for a job right now',
      inPlaces: 'in {places}',
      more: '{count} more',
      levels: {
        intern: 'intern',
        junior: 'junior',
        mid: 'mid-level',
        senior: 'senior',
        lead: 'lead',
        principal: 'principal',
        manager: 'manager',
        director: 'director',
        executive: 'executive',
      } as Record<string, string>,
      countries: { US: 'the US', GB: 'the UK' } as Record<string, string>,
      nothing:
        'Your deputy doesn’t know much about you yet. Add your résumé, and it fills in most of this for you.',
      resume: 'Default résumé: {name}.',
      seeResumes: 'See your résumés',
      addResume: 'Add your résumé',
    },
    /** #856: a closed section's heading, and the line that brings out what isn't filled in. */
    section: {
      filled: '{filled} of {total} filled',
      unsaved: 'Not saved yet',
      more: '{count} more you can add',
      allEmpty: '{count} you can add',
    },
    /** #1241: the page's three sections, each with one purpose. */
    parts: {
      looking: {
        title: 'What you’re looking for',
        line: 'This decides which jobs your deputy finds. Most of it comes from your sign-up.',
      },
      about: {
        title: 'About you',
        line: 'What goes on your résumés, drafts and forms. Most of it comes from your résumé, so check it’s right.',
      },
      deleteInSettings: 'To delete your account, go to Settings.',
      editName: 'Edit name and headline',
    },
    /** #1241: Profile → Skills → Languages. */
    languages: {
      title: 'Languages',
      value: '{name} ({level})',
      nameN: 'Language {n}',
      levelN: 'How well, language {n}',
      levels: {
        basic: 'Basic',
        conversational: 'Conversational',
        professional: 'Professional',
        native: 'Native or fluent',
      },
      add: 'Add another language',
    },
    /** A fact with nothing saved yet. */
    notAdded: 'Not added',
    /** The prototype's chip in its place: it opens the group's form. */
    addFact: 'Add {label}',
    answerFact: 'Answer',
    required: 'Required',
    optional: 'Optional',
    /** A group's button that opens its form; the group's title follows it, for screen readers. */
    edit: 'Edit',
    save: 'Save',
    cancel: 'Cancel',
    /** Beside a group's title once its form saved (and said: "{group} saved."). */
    saved: 'Saved',
    savedSaid: '{group} saved.',
    about: {
      title: 'About you',
      line: 'How you introduce yourself on drafts and application forms.',
      name: {
        title: 'Name and headline',
        firstName: 'First name',
        lastName: 'Last name',
        preferredName: 'Preferred name',
        headline: 'Headline',
        preferredNameHint: 'What your deputy calls you. Forms use your full name.',
        headlineHint: 'One line about the work you do best.',
        summary: 'Summary',
        summaryHint: 'A few lines about you, for drafts and forms that ask for one.',
      },
      contact: {
        title: 'Contact and location',
        email: 'Email',
        phone: 'Phone',
        city: 'City',
        country: 'Country',
        /** The phone's two parts, in its form. */
        phoneCode: 'Country code',
        phoneNumber: 'Phone number',
        postalCode: 'Postal code',
        timezone: 'Time zone',
        /** #1241: the zones of the countries served (US, UK, India). */
        timezones: {
          'America/New_York': 'Eastern Time (US)',
          'America/Chicago': 'Central Time (US)',
          'America/Denver': 'Mountain Time (US)',
          'America/Phoenix': 'Arizona Time (US)',
          'America/Los_Angeles': 'Pacific Time (US)',
          'America/Anchorage': 'Alaska Time (US)',
          'Pacific/Honolulu': 'Hawaii Time (US)',
          'Europe/London': 'UK Time',
          'Asia/Kolkata': 'India Standard Time',
        },
        timezoneNone: 'Not set',
      },
      links: {
        title: 'Links',
        linkedin: 'LinkedIn',
        github: 'GitHub',
        portfolio: 'Portfolio',
        website: 'Website',
        other: 'Other links',
        linkHint: 'A web address, like linkedin.com/in/your-name.',
        otherHint: 'One address per line, up to {max}.',
      },
    },
    errors: {
      preferredNameInvalid: 'Check your preferred name.',
      headlineInvalid: 'Check your headline.',
      summaryInvalid: 'Keep your summary under 5,000 characters.',
      postalCodeInvalid: 'Check your postal code.',
      timezoneInvalid: 'Pick a time zone from the list.',
      languageInvalid: 'Check this language.',
      phoneCodeInvalid: 'Use a code like +1, +44, or +91.',
      phoneNumberInvalid: 'Use digits, spaces, dashes, or brackets.',
      phoneNumberMissing: 'Enter the number, or clear the country code.',
      linkInvalid: 'Enter a web address, like linkedin.com/in/your-name (https only).',
      otherLinksInvalid: 'Check each address: one per line, https only.',
      otherLinksTooMany: 'Add at most {max} addresses.',
      /** Refused as out of date: something this form doesn't show was saved meanwhile. */
      savedMeanwhile:
        'Something else in your profile was saved meanwhile. Press Save to save this too.',
      changedElsewhere:
        'Your profile changed somewhere else. It shows here now: check it, then save.',
    },
    /** #614: the skills they have, and their answers to ones jobs asked for that they don't. */
    skills: {
      title: 'Skills',
      line: 'What you have, and what you said about skills jobs asked for.',
      loading: 'Loading your skill answers',
      loadFailed: 'Your skill answers didn’t load.',
      retry: 'Try again',
      have: {
        title: 'Skills you have',
        line: 'Used in your tailored résumés and letters.',
        none: 'None yet.',
      },
      learning: {
        title: 'Skills you’ll learn',
        line: 'Shown on your résumés as “Currently learning”, never as skills you have.',
        none: 'None yet.',
      },
      notForMe: {
        title: 'Not for you',
        line: 'Left out when a job asks for them. Remove one to be asked again.',
        none: 'None.',
      },
      /** The closed section's heading (#856): how many skills they have. */
      noneState: 'No skills yet',
      state: '{count} skills',
      oneState: '1 skill',
      haveNow: 'I have it now',
      haveNowName: 'I have it now: {skill}',
      haveSaid: '{skill} was added to the skills you have.',
      remove: 'Remove',
      removeName: 'Remove {skill}',
      removing: 'Removing…',
      removed: '{skill} removed.',
      failed: 'Couldn’t change {skill}. Try again.',
    },
    /** #674: where something shown came from, when the person didn't type it here. */
    source: {
      resume: 'Read from your résumé: check it',
      assistant: 'Saved by {name} on {day}',
      /** An assistant through the shared client (#246), whose app isn't known. */
      anAssistant: 'an assistant',
    },
    /** #674: what the deputy read in the résumé. */
    resume: {
      title: 'From your résumé',
      line: 'What your deputy read in your résumé. Drafts and forms use it, so fix anything it got wrong.',
      readFrom:
        'From {name}, your default résumé. Edit changes its sections, which every draft starts from.',
      noResume:
        'No résumé yet. Add one under You, then Résumés, and what your deputy reads in it shows here.',
      /** The closed section's heading (#856), with no résumé. */
      noneState: 'No résumé yet',
      reading: 'Your deputy is still reading your résumé.',
      loading: 'Loading what your deputy read in your résumé',
      loadFailed: 'What your deputy read in your résumé couldn’t load.',
      retry: 'Try again',
      present: 'present',
      experience: { title: 'Recent roles', none: 'None found.' },
      education: { title: 'Education', none: 'None found.' },
      years: {
        title: 'Experience',
        label: 'Years of experience',
        value: '{years} years',
        hint: 'A whole number. Forms that ask for it get this.',
        invalid: 'Enter a whole number of years, from 0 to 70.',
      },
    },
    /** #674: the set-up's answers about the search, and the search settings. */
    search: {
      title: 'Your search',
      line: 'How your deputy searches: what you told it, and the settings an assistant can save too.',
      loading: 'Loading your search settings',
      loadFailed: 'Your search settings couldn’t load.',
      savedMeanwhile: 'Other settings were saved meanwhile. Press Save to save this too.',
      changedElsewhere:
        'These settings changed somewhere else. They show here now: check them, then save.',
      /**
       * #549: "How actively are you looking?", saved on the profile (`SearchStatusGroup`). Its options are
       * `getStarted.status.options` and one more.
       */
      status: {
        title: 'Search status',
        label: 'How actively you’re looking',
        /** #551: shown to premium accounts only (the daily picks are premium). */
        hint: 'Choose Not looking right now to pause your daily picks. Choose another answer to start them again.',
        notLooking: 'Not looking right now',
        /** #700: shown to premium accounts only, under the answer. */
        awayPause: 'Daily picks pause after 30 days away, and start again when you come back.',
        savedMeanwhile: 'Other details were saved meanwhile. Press Save to save this too.',
        changedElsewhere:
          'This answer changed somewhere else. It shows here now: check it, then save.',
      },
      /** #546: the day's picks by email (the profile's `picksEmail`); off unless chosen. #551: shown to premium accounts only. */
      dailyEmail: {
        title: 'Daily email',
        label: 'Email me my daily job picks',
        hint: 'Once a day, when new picks are saved to Jobs for you, we email you up to 3 of them. Each email has a link to stop them.',
        yes: 'Yes',
        no: 'No',
      },
      kind: {
        title: 'Level and how you work',
        levels: 'Levels',
        levelsHint: 'Roles at other levels are kept out. None picked: any level.',
        workplace: 'Where',
        types: 'Job type',
      },
      where: {
        title: 'Places and pay',
        places: 'Places',
        pay: 'Lowest pay',
        payValue: '{amount} {currency} {period}',
        payLabel: 'Lowest pay ({currency} {period})',
        payHint: 'Jobs that say they pay less are kept out. Leave it empty for any pay.',
        payInvalid: 'Enter the pay as a number, such as 120000.',
        defaultCurrency: 'USD',
        /** #1241: the places searched in; each one's country also picks its work questions. */
        placesHint: 'Your deputy looks for jobs here, and asks if you can work in each country.',
        cityN: 'City {n}',
        countryN: 'Country {n}',
        countryNone: 'Choose a country',
        addPlace: 'Add another place',
        placeInvalid: 'Check this place.',
      },
      /** #1036: what leaves a job out of the results, off unless saved. */
      leaveOut: {
        title: 'More filters',
        /** A filter with nothing saved. */
        off: 'Off',
        /** None of them is on. */
        none: 'None on. Leave out companies or words, or see only recent jobs or jobs that state pay.',
        companies: 'Leave out companies',
        companiesHint:
          'Matched by the company’s name as the posting gives it. A company posting under another name can still appear.',
        add: 'Add',
        addName: 'Add company',
        added: '{company} added.',
        listName: 'Companies left out',
        /** The remove button's mark, shown (its name says which company). */
        removeMark: '×',
        removeName: 'Remove {company}',
        removed: '{company} removed.',
        empty: 'Type a company’s name first.',
        duplicate: '{company} is already in your list.',
        full: 'You can leave out up to {max} companies. Remove one to add another.',
        tooLong: 'Use at most {max} characters.',
        companiesInvalid: 'Check the company names: up to 50, each up to 100 characters.',
        words: 'Leave out jobs that mention',
        wordsHint: 'One word or phrase a line, up to 50. Only job titles are checked.',
        wordsInvalid: 'Each line can be up to 60 characters, and up to 50 lines.',
        posted: 'Posted',
        anyTime: 'Any time',
        postedHint: 'A job that gives no date is still shown.',
        postedWithin: {
          day: 'In the last day',
          three_days: 'In the last 3 days',
          week: 'In the last week',
          month: 'In the last month',
        } as Record<string, string>,
        pay: 'Stated pay',
        payStated: 'Only jobs that state pay',
        payHint: 'Most postings state no pay, so this hides most jobs.',
        applies:
          'Companies, posted date and stated pay change Jobs for you at once. Words apply to your next searches: a job already there stays until a search reads it again.',
      },
      levelNames: {
        intern: 'Intern',
        junior: 'Junior',
        mid: 'Mid-level',
        senior: 'Senior',
        lead: 'Lead',
        principal: 'Principal',
        manager: 'Manager',
        director: 'Director',
        executive: 'Executive',
      } as Record<string, string>,
      workplaceNames: {
        remote: 'Remote',
        hybrid: 'Hybrid',
        onsite: 'On-site',
        remote_or_hybrid: 'Remote or hybrid',
      } as Record<string, string>,
      typeNames: {
        full_time: 'Full-time',
        part_time: 'Part-time',
        contract: 'Contract',
        internship: 'Internship',
        temporary: 'Temporary',
      } as Record<string, string>,
      /** What a pay is for, as `perPeriod` (copy/index.ts) says it. */
      periods: { year: 'a year', month: 'a month', hour: 'an hour' } as Record<string, string>,
      /** One newer than this page. */
      otherPeriod: 'a {period}',
    },
    preferences: {
      title: 'Job preferences',
      line: 'What your deputy looks for.',
      roles: {
        title: 'Target roles',
        none: 'None yet. Add the job titles your deputy should look for.',
        /** The closed section's heading (#856). */
        noneState: 'No target roles yet',
        moreState: '{title} and {more} more',
        tooMany: 'Up to {max} roles fit, and {count} are chosen. Remove {extra} to save.',
        changedElsewhere:
          'Your roles changed somewhere else. They show here now: check them, then save.',
      },
      /** #615: the search setting an assistant can save too (save_search_settings). */
      sponsors: {
        title: 'Visa sponsorship',
        label: 'Only employers known to sponsor',
        hint: 'Shows a job only if its text offers sponsorship or its employer is on a government record of visa sponsors. Jobs where neither is known are hidden. Applies to your next searches.',
        yes: 'Yes',
        no: 'No, show every job',
        loading: 'Loading your search settings',
        loadFailed: 'Your search settings couldn’t load.',
        savedMeanwhile: 'Other settings were saved meanwhile. Press Save to save this too.',
        changedElsewhere:
          'This setting changed somewhere else. It shows here now: check it, then save.',
      },
    },
    /** #53: the answers application forms ask for, and the voluntary self-identification. */
    answers: {
      title: 'Application answers',
      line: 'What forms ask every time. Your deputy fills these in; anything you leave blank is left for you.',
      /** A yes/no or list answer with nothing chosen (its first option). */
      notAnswered: 'Not answered',
      loading: 'Loading your answers',
      loadFailed: 'Your answers couldn’t load.',
      retry: 'Try again',
      yes: 'Yes',
      no: 'No',
      /** Below the section: what is never filled in for the person. */
      neverGuessed:
        'Your deputy never answers these for you: legal statements and signatures, consent to background checks, criminal history, whether you worked somewhere before, and questions that need your own words.',
      work: {
        title: 'Work authorization',
        authorized: 'Can you legally work in the United States?',
        sponsorship: 'Will you need visa sponsorship, now or in the future?',
        /** The same questions, short, beside the saved answers. */
        authorizedFact: 'Allowed to work in the US',
        sponsorshipFact: 'Needs visa sponsorship',
        /** #1241: one group for each country searched in (US, UK, India), in its own words. */
        titleFor: 'Work authorization: {country}',
        countries: {
          US: {
            name: 'United States',
            authorized: 'Can you legally work in the United States?',
            sponsorship: 'Will you need visa sponsorship (such as H-1B), now or in the future?',
            authorizedFact: 'Allowed to work in the US',
            sponsorshipFact: 'Needs visa sponsorship',
          },
          GB: {
            name: 'United Kingdom',
            authorized: 'Do you have the right to work in the UK?',
            sponsorship: 'Will you need a Skilled Worker visa, now or in the future?',
            authorizedFact: 'Right to work in the UK',
            sponsorshipFact: 'Needs a Skilled Worker visa',
          },
          IN: {
            name: 'India',
            authorized: 'Are you legally eligible to work in India?',
            sponsorship: 'Will you need an employment visa, now or in the future?',
            authorizedFact: 'Eligible to work in India',
            sponsorshipFact: 'Needs an employment visa',
          },
        },
      },
      availability: {
        title: 'Availability',
        notice: 'Notice period, in days',
        noticeFact: 'Notice period',
        noticeHint: '0 if you can start right away.',
        start: 'Earliest start date',
        /** As the facts show a notice period. */
        days: '{days} days',
        oneDay: '1 day',
      },
      pay: {
        title: 'Pay',
        min: 'Expected pay, from ({currency})',
        max: 'Up to ({currency})',
        maxHint: 'Optional.',
        period: 'Per',
        periods: { year: 'Year', hour: 'Hour' } as Record<string, string>,
        /** The facts' line for the range: "$150,000–$180,000 a year". */
        expected: 'Expected pay',
        range: '{from}–{to} {per}',
        from: '{from} {per}',
        per: { year: 'a year', hour: 'an hour' } as Record<string, string>,
        /** Why current pay is not asked. */
        note: 'Your current pay is never stored. Many US states ban asking for it.',
      },
      setup: {
        title: 'Work setup',
        setups: 'Open to',
        setupNames: { remote: 'Remote', hybrid: 'Hybrid', onsite: 'On-site' } as Record<
          string,
          string
        >,
        relocate: 'Willing to relocate?',
        relocateFact: 'Willing to relocate',
      },
      other: {
        title: 'Other questions',
        over18: 'Are you 18 or older?',
        over18Fact: '18 or older',
        clearance: 'Security clearance',
        clearances: {
          none: 'None',
          public_trust: 'Public Trust',
          confidential: 'Confidential',
          secret: 'Secret',
          top_secret: 'Top Secret',
          ts_sci: 'TS/SCI',
        } as Record<string, string>,
        pronouns: 'Pronouns',
        pronounsHint: 'Optional, for example she/her.',
        heard: 'How did you hear about us?',
        heardFact: 'How you heard about the job',
        heardHint: 'Your answer on every form that asks.',
        heardNames: {
          company_website: 'Company website',
          job_board: 'Job board',
          linkedin: 'LinkedIn',
          referral: 'Referral',
          recruiter: 'Recruiter',
          social_media: 'Social media',
          other: 'Other',
        } as Record<string, string>,
      },
      voluntary: {
        title: 'Voluntary self-identification',
        /** While every answer is declined. */
        off: 'Not shared: forms get “I don’t wish to answer”.',
        why: 'US employers ask these to report on equal opportunity. Answering is up to you, and it never changes how your deputy finds or scores jobs. Stored encrypted and never sent to AI.',
        decline: 'I don’t wish to answer',
        gender: 'Gender',
        genders: { female: 'Female', male: 'Male', non_binary: 'Non-binary' } as Record<
          string,
          string
        >,
        hispanicLatino: 'Are you Hispanic or Latino?',
        hispanicLatinoFact: 'Hispanic or Latino',
        race: 'Race',
        races: {
          american_indian_alaska_native: 'American Indian or Alaska Native',
          asian: 'Asian',
          black_african_american: 'Black or African American',
          native_hawaiian_pacific_islander: 'Native Hawaiian or Other Pacific Islander',
          white: 'White',
          two_or_more: 'Two or more races',
        } as Record<string, string>,
        veteran: 'Veteran status',
        veterans: {
          protected: 'I am a protected veteran',
          not_protected: 'I am not a protected veteran',
        } as Record<string, string>,
        disability: 'Disability',
        disabilities: {
          yes: 'Yes, I have a disability (or had one)',
          no: 'No, I don’t have a disability',
        } as Record<string, string>,
      },
      /** #119: the person's own answers to questions beyond the profile. */
      questions: {
        title: 'Your questions',
        empty:
          'None yet. When a form asks something your profile doesn’t cover, your deputy offers to save your answer here, to fill in next time.',
        why: 'Your deputy fills these in when a form asks the same question again, however it’s worded.',
        question: 'Question {n}',
        answer: 'Your answer',
        add: 'Add a question',
        remove: 'Remove',
        removeNamed: 'Remove question {n}',
        removed: 'Question removed.',
        nothing: 'Nothing changed.',
        changed:
          'Your questions changed somewhere else. They show here now: check them, then save again.',
        errors: {
          questionMissing: 'Enter the question.',
          answerMissing: 'Enter your answer.',
          tooLong: 'Use at most {max} characters.',
          same: 'You have this question already.',
          noWords: 'Ask the question in words.',
          full: 'You can keep at most {max} questions. Remove some first.',
          tooBig: 'Your answers are too long to save together. Shorten or remove some.',
          questionInvalid: 'Check this question.',
          answerInvalid: 'Check this answer.',
        },
      },
      errors: {
        bothWork: 'Answer both questions, or neither.',
        noticeInvalid: 'Use whole days, from 0 to 365.',
        startInvalid: 'Use a real date.',
        minInvalid: 'Use a whole number of dollars.',
        minMissing: 'Enter where the range starts, or clear it.',
        maxInvalid: 'Use a whole number, at least where the range starts.',
        pronounsInvalid: 'Use up to 40 characters.',
        choiceInvalid: 'Choose one of the answers.',
        savedMeanwhile: 'Other answers were saved meanwhile. Press Save to save this too.',
        changedElsewhere:
          'Your answers changed somewhere else. They show here now: check them, then save.',
      },
    },
    /** Country codes as shown (the US-only launch). */
    countries: { US: 'United States', GB: 'United Kingdom', IN: 'India' } as Record<string, string>,
  },
  /**
   * #304: where people write to us (the footer, Help, the privacy policy). THE MAINTAINER CHOOSES
   * IT: the store listings show it too.
   */
  support: {
    email: 'support@jobdeputy.com',
    /** The signed-in footer's link to the support address (#846; first the set-up's). */
    contact: 'Contact support',
  },
  /** #304: the footer under every public page, and #846 the signed-in ones' one line of links (the round 7 prototype's `.site-footer`). */
  footer: {
    brand: 'JobDeputy',
    /** Under the footer's logo, above the support address. */
    writeToUs: 'Write to us',
    label: 'Help and privacy',
    /** The landing's footer column linking to its sections. */
    product: {
      title: 'Product',
      label: 'Product',
      links: [
        { id: 'integrations', name: 'Integrations' },
        { id: 'how-it-works', name: 'How it works' },
        { id: 'faq', name: 'FAQ' },
      ],
    },
    /** The landing's Free tools column: the ATS checker (a link), then the tools on the way. */
    tools: { title: 'Free tools', label: 'Free tools' },
    /** #602: the free résumé templates, third in the Free tools column. */
    resumeTemplates: 'Résumé templates',
    help: 'Help',
    privacy: 'Privacy policy',
    terms: 'Terms',
    /** #376: the data credits page. */
    credits: 'Credits',
    /** #561: the free ATS checker, first in the Free tools column. */
    atsChecker: 'ATS checker',
    /** #773: the free cover letter, second in the Free tools column. */
    coverLetter: 'Cover letter',
    /** The bottom bar's left side: the year is filled in when the page is shown. */
    copyright: '© {year} JobDeputy. All rights reserved.',
    /**
     * The bottom bar's right side: the social logos, each a link to our page there (a new tab).
     */
    social: {
      label: 'Social media',
      linkedin: 'JobDeputy on LinkedIn',
      youtube: 'JobDeputy on YouTube',
      github: 'JobDeputy on GitHub',
      instagram: 'JobDeputy on Instagram',
    },
    /** Read after Help's and Privacy's names from inside the app. */
    newTabHint: '(opens in a new tab)',
  },
  /** #304: the public pages' frame (privacy, help), the same signed in or not. */
  publicPages: {
    open: 'Go to my dashboard',
  },
  /**
   * #304: the public help page (`/help`), what the store listings link to. Claude's steps and
   * values are the Connect page's (connectPage.claude), so the two never differ.
   */
  /**
   * #788: the public guide pages, one for each thing people search for. A guide is a list of
   * questions, each answered in full (no "Read more"). In an answer, {help}, {privacy},
   * {atsChecker} and {claudeGuide} become links to those pages.
   */
  guides: {
    eyebrow: 'Guide',
    /**
     * The text of the links {help}, {privacy} and {atsChecker} become; {claudeGuide} is that
     * guide's name.
     */
    helpLink: 'Help',
    privacyLink: 'privacy policy',
    atsCheckerLink: 'free ATS checker',
    /** The footer's column of guides; each link is the guide's `footerName`. */
    footer: { title: 'Guides', label: 'Guides' },
    /** Each example request, quoted. */
    quoted: '“{item}”',
    claude: {
      /** The page title in the browser tab, and the text of a link to the guide. */
      tabTitle: 'Job search with Claude',
      /** Its name in the footer's Guides column: short, since the column is narrow. */
      footerName: 'Job search with Claude',
      title: 'Run your job search from Claude.',
      intro:
        'Connect JobDeputy to Claude, then ask it to find jobs that fit you, tailor your résumé for each one and keep track of your applications. This page shows how to connect, what to ask, and what stays with you.',
      /** What a search engine shows under the page's title. */
      metaDescription:
        'How to use Claude for your job search with JobDeputy: connect it, ask for jobs that fit you, get a résumé tailored to each one, and track your applications.',
      sectionsLabel: 'Job search with Claude',
      /** The accessible name of the list of example requests. */
      examplesLabel: 'Things to ask',
      /**
       * Each question: `answer` is its paragraphs, `points` a list under them. The page adds the
       * connect steps under `connect` and `claude-code`.
       */
      sections: [
        {
          id: 'what',
          title: 'What can Claude do for my job search?',
          answer: [
            'JobDeputy gives Claude your job search to work with: your profile and résumé, the open jobs JobDeputy holds, the jobs it keeps for you, and your applications. What Claude does there is saved to your JobDeputy account, so it is still there in your next conversation and on jobdeputy.com.',
            'With JobDeputy connected, Claude can:',
          ],
          points: [
            'Find open jobs that fit what you are looking for, or read a company’s careers page you give it.',
            'Score how well each job fits you, so the best ones come first.',
            'Draft a résumé tailored to a company’s jobs, or a cover letter for one job, for you to review.',
            'Record the applications you send, and move them on as you hear back.',
          ],
        },
        {
          id: 'ask',
          title: 'What should I ask it?',
          answer: ['Ask in your own words. A few to start with:'],
          examples: [
            'Where do I stand with my job search?',
            'Find me backend engineer jobs in Seattle.',
            'Find jobs at this careers page: …',
            'Tailor my résumé for the job at Acme.',
            'Write a cover letter for it.',
            'I applied to Acme yesterday.',
            'I got an interview at Acme.',
          ],
        },
        {
          id: 'connect',
          title: 'How do I connect JobDeputy to Claude?',
          answer: ['Add JobDeputy as a custom connector in Claude. The steps are below.'],
        },
        {
          id: 'claude-code',
          title: 'Can I use it from Claude Code?',
          answer: [
            'Yes. JobDeputy is an MCP server, so Claude Code can use it from your terminal.',
          ],
        },
        {
          id: 'allow',
          title: 'What can Claude see and change?',
          answer: [
            'Only what you allow. The first time Claude needs something, JobDeputy sends you a link, and you tick what it may do. You can change that, or disconnect Claude, at any time in JobDeputy.',
            'What each permission lets it do is on the {help} page.',
          ],
        },
        {
          id: 'apply',
          title: 'Does Claude apply to jobs for me?',
          answer: [
            'Not unless you turn that on. Claude gets an application ready: the job, your tailored résumé and your answers. You review the form and click Submit yourself, and then Claude records it.',
            'Once Claude has helped you send 10 applications in a row exactly as it prepared them, JobDeputy lets you turn on auto-apply for it. Only you can turn it on, and you can turn it off at any time.',
          ],
        },
        {
          id: 'account',
          title: 'Do I need a JobDeputy account?',
          answer: [
            'Yes. Claude asks you to sign in to JobDeputy when you connect it.',
            'JobDeputy is in a private beta, and sign-up is by invitation only for now.',
          ],
        },
        {
          id: 'data',
          title: 'What happens to my data?',
          answer: [
            'JobDeputy never sells your data, uses it for advertising, or uses it to train AI models. Claude sees only what you allowed.',
            'The {privacy} has the details.',
          ],
        },
      ],
    },
    /** #788: Cursor, VS Code, OpenAI Codex and other MCP apps (the Connect page's "Other apps"). */
    codingApps: {
      tabTitle: 'Job search with Cursor, VS Code and Codex',
      footerName: 'Cursor, VS Code and Codex',
      title: 'Run your job search from Cursor, VS Code or Codex.',
      intro:
        'If you already work in a coding assistant, your job search can live there too. Connect JobDeputy to Cursor, VS Code, OpenAI Codex or another MCP app, then ask it to find jobs that fit you, tailor your résumé and keep track of your applications.',
      metaDescription:
        'Connect JobDeputy to Cursor, VS Code or OpenAI Codex as an MCP server, then find jobs that fit you, tailor your résumé and track applications from your editor.',
      sectionsLabel: 'Job search with Cursor, VS Code and Codex',
      examplesLabel: 'Things to ask',
      /** The page adds the server address under `connect`. */
      sections: [
        {
          id: 'what',
          title: 'What can a coding assistant do for my job search?',
          answer: [
            'JobDeputy gives your assistant your job search to work with: your profile and résumé, the open jobs JobDeputy holds, the jobs it keeps for you, and your applications. What it does there is saved to your JobDeputy account, so it is still there in your next session and on jobdeputy.com.',
            'With JobDeputy connected, your assistant can:',
          ],
          points: [
            'Find open jobs that fit what you are looking for, or read a company’s careers page you give it.',
            'Score how well each job fits you, so the best ones come first.',
            'Draft a résumé tailored to a company’s jobs, or a cover letter for one job, for you to review.',
            'Record the applications you send, and move them on as you hear back.',
          ],
        },
        {
          id: 'ask',
          title: 'What should I ask it?',
          answer: ['Ask in your own words. A few to start with:'],
          examples: [
            'Where do I stand with my job search?',
            'Find me backend engineer jobs in Seattle.',
            'Find jobs at this careers page: …',
            'Tailor my résumé for the job at Acme.',
            'I applied to Acme yesterday.',
          ],
        },
        {
          id: 'connect',
          title: 'How do I connect JobDeputy to Cursor, VS Code or Codex?',
          answer: [
            'JobDeputy is a remote MCP server with sign-in. In your app, add a remote (HTTP) MCP server with the address below, then sign in to JobDeputy when the app opens your browser.',
            'VS Code and OpenAI Codex need only the address. Give Codex the address exactly as it is shown here.',
            'Cursor, Gemini CLI and other MCP apps also need an OAuth Client ID. Sign in to JobDeputy and open Settings, then AI assistants, then “Another app”, to copy it.',
          ],
        },
        {
          id: 'allow',
          title: 'What can my assistant see and change?',
          answer: [
            'Only what you allow. The first time it needs something, JobDeputy sends you a link, and you tick what it may do. You can change that, or disconnect it, at any time in JobDeputy.',
            'These apps share one connection, with lower limits than Claude’s, so allowing one allows them all. What each permission lets them do is on the {help} page.',
          ],
        },
        {
          id: 'apply',
          title: 'Does it apply to jobs for me?',
          answer: [
            'No. Your assistant gets an application ready: the job, your tailored résumé and your answers. You review the form and click Submit yourself, and then it records the application.',
            'These apps sign in on your computer and share one connection, so JobDeputy never lets them apply on their own.',
          ],
        },
        {
          id: 'others',
          title: 'What about Claude and ChatGPT?',
          answer: [
            'Claude and Claude Code connect in their own way, with a guide of their own: {claudeGuide}.',
            'ChatGPT is coming soon.',
          ],
        },
        {
          id: 'account',
          title: 'Do I need a JobDeputy account?',
          answer: [
            'Yes. Your app asks you to sign in to JobDeputy when you connect it.',
            'JobDeputy is in a private beta, and sign-up is by invitation only for now.',
          ],
        },
        {
          id: 'data',
          title: 'What happens to my data?',
          answer: [
            'JobDeputy never sells your data, uses it for advertising, or uses it to train AI models. An assistant you connect sees only what you allowed.',
            'The {privacy} has the details.',
          ],
        },
      ],
    },
    /** #788: how a résumé is tailored here. Each claim is one decision 0015 makes. */
    tailoring: {
      tabTitle: 'Tailor your résumé with AI',
      footerName: 'Tailor a résumé with AI',
      title: 'Tailor your résumé to a job, and keep it true.',
      intro:
        'A tailored résumé says what you have done in the words a job asks for. JobDeputy rewrites yours for each company you apply to, checks every claim against your own résumé, and shows how well it matches before you send it.',
      metaDescription:
        'How to tailor your résumé to a job with AI without inventing anything: what changes, what never changes, the ATS match score, and how each claim is checked.',
      sectionsLabel: 'Tailoring a résumé with AI',
      examplesLabel: 'Things to ask',
      sections: [
        {
          id: 'why',
          title: 'Why tailor a résumé at all?',
          answer: [
            'An applicant tracking system (ATS) is the software many employers use to collect applications. It reads your résumé into fields and lets recruiters search it by keyword.',
            'A tailored résumé says what you have really done in the words the job posting uses, so that search finds you.',
          ],
        },
        {
          id: 'changes',
          title: 'What does JobDeputy change in my résumé?',
          answer: [
            'Three things only: your summary, your skills list, and the bullets under each role.',
            'Your employers, job titles, dates, schools and degrees stay exactly as they are in your résumé.',
          ],
        },
        {
          id: 'true',
          title: 'How does it keep my résumé true?',
          answer: [
            'The AI writes a draft, and then plain code checks that draft against your own résumé. A draft is thrown away if it:',
          ],
          points: [
            'has a number your résumé doesn’t have, such as a made-up result or years of experience;',
            'has a link or an email address your résumé doesn’t have;',
            'lists a skill, or uses a keyword from the job, that nothing you have done shows;',
            'repeats a keyword over and over.',
          ],
        },
        {
          id: 'skills',
          title: 'What if I have a skill my résumé doesn’t mention?',
          answer: [
            'JobDeputy lists the keywords a job asks for that your résumé is missing. Mark one “I have this” only if it is true, and it is used from then on.',
          ],
        },
        {
          id: 'score',
          title: 'What is the ATS match score?',
          answer: [
            'A percentage for each job: how much of what the posting asks for your résumé shows. Code works it out, not the AI, so the same résumé and job always get the same score.',
            'JobDeputy shows the score of your own résumé and of the tailored one side by side. Many jobs can’t honestly reach a high score, because a posting may ask for skills you don’t have. JobDeputy says so rather than padding your résumé, and you can still apply.',
          ],
        },
        {
          id: 'each',
          title: 'Is it one résumé for every job?',
          answer: [
            'One for each company. JobDeputy keeps the roles that fit you best at a company, up to 3, and writes one version of your résumé for them. A cover letter is written for one job at a time.',
          ],
        },
        {
          id: 'how',
          title: 'How do I tailor mine?',
          answer: [
            'In JobDeputy, open a job in Jobs for you and choose Tailor résumé. You get a version to preview and to download as a PDF or a Word file.',
            'Or ask your AI assistant. Its draft goes through the same checks, and is used only once you choose it. To connect one, see {claudeGuide}.',
          ],
          examples: ['Tailor my résumé for the job at Acme.', 'Write a cover letter for it.'],
        },
        {
          id: 'ats',
          title: 'Will an ATS read the file?',
          answer: [
            'The tailored résumé is laid out in one plain template made for applicant tracking systems.',
            'To check a résumé you already have, use the {atsChecker}.',
          ],
        },
        {
          id: 'data',
          title: 'Who reads my résumé?',
          answer: [
            'JobDeputy’s own AI model, or your own AI provider if you add your key. JobDeputy never sells your data, uses it for advertising, or uses it to train AI models.',
            'The {privacy} has the details.',
          ],
        },
        {
          id: 'account',
          title: 'Can I try it now?',
          answer: [
            'You need a JobDeputy account. JobDeputy is in a private beta, and sign-up is by invitation only for now.',
          ],
        },
      ],
    },
  },
  helpPage: {
    eyebrow: 'Help',
    title: 'Connect your assistant.',
    intro:
      'How to use JobDeputy from Claude and other assistants, what the browser extension does, and what each permission lets an assistant do.',
    /** The page title in the browser tab. */
    tabTitle: 'Help',
    sectionsLabel: 'Help topics',
    /** The fold under each question's short answer (the same layout as the privacy policy). */
    readMore: 'Read more',
    claude: {
      title: 'How do I connect JobDeputy to Claude?',
      summary:
        'Add JobDeputy as a custom connector in Claude, or as an MCP server in Claude Code. The steps are below.',
      /** Where the site has no assistant server (or it didn't load): where the values are. */
      signInForValues:
        'Sign in to JobDeputy and open Settings, then AI assistants: it shows how to add JobDeputy to Claude, and to other apps under “Another app”.',
    },
    chatgpt: {
      title: 'Can I use it from ChatGPT?',
      summary: 'Not yet: it’s coming soon. Until then, use JobDeputy from Claude or Claude Code.',
    },
    extension: {
      title: 'What does the browser extension do?',
      summary:
        'It fills job applications with your saved answers on the job sites it supports. You review every field and click Submit yourself.',
      permissionsLine: 'It asks for these permissions:',
      permissions: [
        {
          name: 'Sign in (identity)',
          why: 'To sign you in to JobDeputy through its own sign-in page. It never sees your password.',
        },
        {
          name: 'Storage',
          why: 'To keep your sign-in and any answers waiting to be saved, in storage the browser clears when it closes.',
        },
        {
          name: 'Fill in forms (scripting)',
          why: 'To fill an application form when you ask it to, on the job sites listed here only.',
        },
        {
          name: 'Greenhouse job pages',
          why: 'To read an application form’s questions and fill them in, and the job posting when you ask for answer drafts.',
        },
        {
          name: 'Lever, Ashby and SmartRecruiters job pages (optional)',
          why: 'Asked for only when you turn on filling for those sites.',
        },
        {
          name: 'JobDeputy',
          why: 'To read your profile, answers and résumés with your own sign-in, and to save what you choose to save.',
        },
      ],
    },
    /** #857: only where the site has the in-app chat. */
    chat: {
      title: 'Can I chat with my deputy?',
      summary:
        'Yes, with your own OpenAI or Anthropic key. Ask in your own words what to apply to, what is waiting on you, or about a job. Your deputy can read your profile, jobs, résumés and applications to answer. It never changes anything by itself: when it suggests a change, you see it and choose. It can’t apply for you. You can send up to {count} messages a day. Conversations aren’t kept: closing the tab, or signing out in it, clears them.',
    },
    /** #1213: where the chat is, too. */
    practice: {
      title: 'Can I practise an interview?',
      summary:
        'Yes, for a job you applied to, with your own OpenAI or Anthropic key. Open Interview prep and choose the job. Your deputy asks you {questions} questions from its posting and your résumé, one at a time, says how to make each answer stronger, and ends with what to work on. You type your answers, and there are no scores. It’s practice: a real interviewer may ask other things. You can do about {practices} practices a day. Your answers aren’t kept: closing the tab, or signing out in it, clears them.',
    },
    permissions: {
      title: 'What can a connected assistant do?',
      summary:
        'Only what you allow. The first time an assistant needs something, JobDeputy sends you a link, and you tick what it may do.',
      scopesLine: 'What each permission lets it do:',
      scopes: {
        'profile:read':
          'Read your profile, your saved answers to application questions, your target roles and your search settings. Never your voluntary self-identification answers.',
        'jobs:read': 'Read the jobs JobDeputy found for you, your searches and their companies.',
        'search:run':
          'Start a new search of a careers page you give it, or save a job you found from its text (each counts as one search). These searches never use your AI key.',
        'ratings:write': 'Score how well jobs fit you, so the best ones come first.',
        'documents:read':
          'Read your résumés, their tailored versions, cover letters and answer drafts, and open short-lived download links to them.',
        'drafts:write':
          'Save drafts of answers, résumés and cover letters. A draft stays a draft until you use it.',
        'skills:write': 'Add skills to your profile.',
        'preferences:write':
          'Save the roles you are looking for and your search settings (places, how you work, level, pay, visa sponsorship), once you have said what you want.',
        'applications:read': 'Read your applications and their stages.',
        'applications:write':
          'Record an application you sent, move it through its stages (interviewing, offer, and so on), and prepare the packet of what it will send for one.',
      },
      always: [
        'An assistant never sees your AI keys or AI settings, your activity history, or your voluntary self-identification answers, and it can’t change its own permissions or delete your account.',
        'It never applies for you on its own unless you turn on auto-apply for it, which you can only do in JobDeputy after it has helped you send 10 applications in a row exactly as prepared.',
        'Change what it may do, or disconnect it, at any time in JobDeputy: open Settings, then AI assistants. An assistant unused for 90 days is disconnected.',
      ],
    },
    contact: {
      title: 'How do I contact you?',
      line: 'Questions, problems or requests about your data: write to us at ',
      privacyBefore: 'How we handle your data is in our ',
      privacyLink: 'privacy policy',
      privacyAfter: '.',
    },
  },
  /**
   * #384: JobDeputyBot's public page (`/bot`), which the crawler's user agent links to. THE
   * MAINTAINER APPROVES ITS WORDS before it goes live. Every statement must stay true of the code
   * and the design: decision 0007 (the crawler's rules), docs/flows/catalog.md (visits, tiers,
   * lanes, opting out) and docs/runbooks/catalog.md. Change a statement here with the code it
   * describes. Blocks may say {email}, a link to the support address, and {source}, a link to the
   * code; a `{ code }` block is shown as code.
   */
  botPage: {
    eyebrow: 'JobDeputyBot',
    title: 'Our crawler, JobDeputyBot.',
    intro:
      'JobDeputyBot reads public job listings for JobDeputy, a job search tool. This page says what it reads, how often, and how to ask it to stop.',
    /** The page title in the browser tab. */
    tabTitle: 'JobDeputyBot',
    /** Above the user agent, shown as code. */
    userAgentLine: 'Every request it makes carries this user agent:',
    sectionsLabel: 'About JobDeputyBot',
    /** The text of the link {source} becomes. */
    sourceLabel: 'its code on GitHub',
    sourceUrl: 'https://github.com/jobdeputy/jobdeputy',
    sections: [
      {
        id: 'reads',
        title: 'What does JobDeputyBot read?',
        blocks: [
          'Public job listings: careers pages, job boards on hiring platforms such as Greenhouse, Lever, Ashby and Workable, and single job postings.',
          'It reads a site for one of two reasons. A person using JobDeputy gives us a link to a careers page, and we read that page and the jobs it lists. Or a job board is in our shared job catalog, and we visit it on a schedule to keep its listings up to date.',
          'It never signs in, and never sends cookies or passwords. It does not read sites whose terms or robots.txt forbid it, such as LinkedIn and Indeed.',
        ],
      },
      {
        id: 'often',
        title: 'How often does it visit?',
        blocks: [
          'A link a person gives us is read when they ask. Each person has a daily limit on the links they can give us.',
          'A job board in our catalog is visited as often as its listings change: twice a day on weekdays and once a day at weekends if they changed in the last 7 days, once a day if they changed in the last 30 days, and once a week after that. A person who gives us a link to the board can also start a visit, and we may come back once a day to read job descriptions.',
          'Each visit, and each link a person gives us, is read one request at a time, with at least a second between its requests to the same site.',
        ],
      },
      {
        id: 'robots',
        title: 'Does it follow robots.txt?',
        blocks: [
          'Yes. It reads your robots.txt before anything else on your site. It follows the rules for JobDeputyBot, or the rules for every crawler (User-agent: *) when none name it. It does this for links people give us too.',
          'A change to your robots.txt applies at once to the next link a person gives us, and to our catalog within 24 hours.',
          'It does not read Crawl-delay. To slow it down, answer 429 (too many requests) or 503: our catalog then waits before it calls your site again, as long as your Retry-After header asks, up to a day, or 15 minutes without one.',
        ],
      },
      {
        id: 'stop',
        title: 'How do I ask JobDeputyBot to stop?',
        blocks: [
          'If you run your own site, add these two lines to your robots.txt. They stop every read of your site, by our catalog and for links people give us:',
          /** What a site writes in its robots.txt to stop every read (shown as code). */
          { code: 'User-agent: JobDeputyBot\nDisallow: /' },
          'If your jobs are on a hiring platform, you can’t change its robots.txt. Write to us at {email} with the address of your job board. We then stop our catalog visiting that board, close the listings in our shared catalog, and stop reading it when a person gives us a link to it.',
          'Closing the listings makes no request to your site. Once we have acted on your request, they usually close within a day.',
        ],
      },
      {
        id: 'who',
        title: 'Who runs it?',
        blocks: [
          'JobDeputy, an open-source project. You can read {source}. Questions about JobDeputyBot: write to us at {email}.',
        ],
      },
    ],
  },
  /**
   * #561: the free ATS checker (`/ats-checker`), public: paste a résumé and a job post, plain text.
   * The check runs in the browser, with no AI and nothing sent anywhere.
   */
  atsPage: {
    /** The tab's title (App adds " · JobDeputy"). */
    tabTitle: 'Free ATS résumé checker: see what the ATS sees',
    metaDescription:
      'Free ATS résumé checker. See your résumé the way an applicant tracking system reads it, your match score for a job, and what to fix first. Read on your device, never uploaded.',
    /** #605: what the picture on a shared link shows (public/social/ats-checker.png). */
    socialImageAlt: 'JobDeputy’s free ATS checker. The panda sits on the JobDeputy logo.',
    eyebrow: 'Free ATS checker',
    titleLines: ['Will an ATS read your résumé?', 'Let your deputy check.'],
    subline:
      'See the text an applicant tracking system gets from your file, how it matches a job, and what to fix. Free, in 30 seconds.',
    trust: ['Free', 'No signup to try', 'Stays on your device'],
    /** The deputy over the tool card: his line and his status pill for each moment. */
    deputy: {
      idle: ['Hand me your résumé.', 'Ready'],
      reading: ['Reading the file…', 'Reading'],
      ready: ['Got it.', 'Résumé in'],
      checking: ['Reading it like an ATS would…', 'Checking'],
      good: ['Looking good!', 'Done'],
      mid: ['A few fixes and you’re in.', 'Done'],
      low: ['Let’s fix this together.', 'Done'],
      limit: ['Sign up free and I’ll keep going.', 'Free checks used'],
      problem: ['I couldn’t read that one.', 'Stuck'],
    },
    stepResume: 'Your résumé',
    drop: 'Drop your résumé here or',
    browse: 'browse',
    dropHint: 'PDF or DOCX, up to 5 MB',
    reading: 'Reading your résumé…',
    remove: 'Remove {file}',
    onDevice: 'Read on your device. Never uploaded or stored.',
    stepJob: 'The job post (optional)',
    jobPlaceholder: 'Paste the job description to see your match score.',
    check: 'Check my résumé',
    freeNote: '3 free checks. Then sign up free to keep going.',
    left: '{count} free checks left',
    leftOne: '1 free check left',
    fileProblems: {
      type: 'Choose a PDF or Word (DOCX) file.',
      size: 'That file is too big: up to 5 MB and 20 pages.',
      empty: 'We couldn’t find any text in this file. Try a PDF exported from Word or Google Docs.',
      scanned: 'This looks like a scanned image. An ATS can’t read it either. Export a text PDF.',
      unreadable: 'We couldn’t read this file. Try a PDF exported from Word or Google Docs.',
    },
    /** The deputy's log while he checks, with this résumé's numbers. */
    log: {
      label: 'What your deputy is doing',
      read: 'Read {words} words from your résumé',
      sections: 'Sections: found {found}',
      noSections: 'Sections: found none',
      contact: 'Email and phone: both here',
      noContact: 'Email and phone: something’s missing',
      layout: 'Layout: one clean column',
      riskyLayout: 'Layout: something risky here',
      dates: 'Dates: checked {count} jobs',
      job: 'Read the job: it asks for {total} things',
      has: '{term}: found it',
      hasNot: '{term}: not here',
      score: 'Working out your score and plan',
    },
    sampleLabel: 'What you’ll get',
    score: 'ATS score',
    /** Beside each part of the score: its points of the most it can have. */
    partPoints: '{points} of {of}',
    /** #1290: the deputy's desk: the check as his own work, in his words. */
    desk: {
      sheet: 'On my desk',
      views: { text: 'As an ATS reads it', file: 'Your file' },
      legendMatch: 'The job asks for it',
      legendFix: 'Worth a fix',
      finding: 'Finding',
      working: 'I’m on it',
      busy: 'Reading your résumé',
      title: 'Here’s what I found',
      done: 'Finished reading',
      stepsDone: 'What I did: {count} steps',
      verdict: {
        good: 'This reads well. Nothing important gets lost.',
        mid: 'Most of this reads well. A few things could get lost.',
        low: 'Parts of this could get lost. Let’s fix it.',
      },
      verdictJob: {
        good: 'You look like a strong match for this job.',
        mid: 'You’re close. Let’s close the gap.',
        low: 'This job asks for a lot I can’t see here yet.',
      },
      matched: 'I looked for {total} things this job asks for and found {matched} in your résumé.',
      noJob: 'Give me a job post too, and I’ll match your résumé to it.',
      found: 'What I’d fix',
      show: 'Show me',
      showLabel: 'Show me finding {number} on the résumé',
      layout: {
        columns: 'You use two columns. Some systems read straight across, so your lines can mix.',
        tables: 'Some text sits in a table. It can come out jumbled.',
        images: 'There are images or text boxes. Any words in them can be skipped.',
        headerContact: 'Your contact details sit in the page header. Many systems skip it.',
      },
      oddDate: [
        '“{line}” has a date that’s easy to misread.',
        'Write it like “Mar 2021” or “03/2021”.',
      ],
      dates: ['“{role}” has no dates.', 'Add when you started and finished.'],
      writing: {
        verbs: [
          '“{example}” doesn’t start with what you did.',
          'Open with a verb, such as “Built” or “Led”.',
        ],
        numbers: ['“{example}” doesn’t show a result.', 'Add a number, if you have one.'],
        firstPerson: ['“{example}” says “I” or “my”.', 'Leave those words out.'],
        cliches: ['“{example}” doesn’t say much.', 'Say what you did, and what changed.'],
        longBullets: ['“{example}” runs long.', 'Keep it under 35 words.'],
      },
      ask: 'The job asks for {term}. Is that something you have?',
      yes: 'Yes, I have it',
      no: 'No',
      skip: 'Skip the rest',
      progress: '{n} of {total}',
      undoLabel: '{term}: {answer}. Change my answer',
      allAsked: 'Thanks, that’s all I needed. Your plan is below.',
      planTitle: 'Your plan',
      planLine: 'I’ve put it in order of what helps most. Tick things off as you go.',
      planEmpty: 'Nothing to fix. It’s ready to send.',
      planAsk:
        'Nothing to fix in the file itself. Say yes above to any skill you have, and I’ll add it here.',
      planGaps:
        'Nothing to fix in the file itself. The job still asks for skills you said you don’t have.',
      now: 'Now',
      after: 'With this plan',
      addKeyword: ['Add “{term}”.', 'Put it in your Skills, and in the job where you used it.'],
      addOther: ['Add “{term}”.', 'Put it where it belongs, such as Education or Certifications.'],
      copyPlan: 'Copy my plan',
      copied: 'Copied',
      notes: 'All my notes, check by check',
      tailor: 'Let your deputy tailor it',
      sampleButton: 'Watch a sample check',
      sampleNote: 'With a made-up résumé. It doesn’t use a free check.',
    },
    /** The file has text, but it doesn't read as a résumé: no score, and no free check used. */
    notResume: {
      title: 'This doesn’t look like a résumé',
      line: 'We read {words} words, but found no sections, contact details or job titles. So there’s no score, and this didn’t use a free check.',
      hint: 'Is it the right file? If it is, add headings such as “Experience”, “Education” and “Skills”.',
      again: 'Choose another file',
    },
    howScore: 'How this score works',
    weightsJob: 'Keywords 50% · Formatting 30% · Sections 20%',
    weightsNoJob: 'Formatting 60% · Sections 40% (paste a job post to add keywords)',
    weightsLow:
      'If your résumé shows under a third of the job’s keywords, the score stays under 50, however well it reads.',
    weightsNote:
      'This is our own score, not an employer’s. Different checkers weigh things differently. Use this to compare versions of your own résumé.',
    parts: { keywords: 'Keywords', formatting: 'Formatting', sections: 'Sections' },
    original: 'Your file',
    parsed: 'As an ATS reads it',
    previewFailed: 'We couldn’t draw a preview of this PDF.',
    fieldsTitle: 'What it found',
    fields: {
      name: 'Name',
      email: 'Email',
      phone: 'Phone',
      linkedin: 'LinkedIn',
      titles: 'Job titles',
      dates: 'Dates',
      education: 'Education',
      skills: 'Skills',
    },
    fieldReason: {
      missing: 'not found',
      header: 'in the header',
      odd: 'unusual format',
      unusual: 'unusual heading',
    },
    tabsLabel: 'Your report',
    tabs: {
      keywords: 'Keywords',
      formatting: 'Formatting',
      sections: 'Sections',
      writing: 'Writing',
    },
    keywordsNoJob: 'Paste a job post above to see keywords.',
    honest: 'Only add skills you really have.',
    inResume: 'In your résumé',
    missing: 'Missing',
    have: 'I have this',
    dont: 'I don’t',
    addList: 'Add to your résumé',
    addWhere: {
      skill: 'Add it to your Skills section.',
      other: 'Mention it in the role where you used it.',
    },
    gaps: 'Skill gaps',
    gapsLine: 'Not suggested: we never tell you to add what you don’t have.',
    required: 'Required',
    preferred: 'Nice to have',
    noKeywords:
      'We found too few skills in this post to give a fair match, so the score covers your résumé only. Paste the whole post, with its requirements.',
    keywordsNote: 'Read from the post by fixed rules, so check the post for anything we missed.',
    pass: 'Pass',
    fail: 'Fix',
    unknown: 'Can’t check',
    formatting: {
      columns: ['Single column', 'Use one column, so an ATS reads your lines in order.'],
      tables: ['No tables', 'Move text out of tables into plain lines.'],
      images: ['No text in images or icons', 'Write anything important as text.'],
      headerContact: [
        'Nothing important in the header or footer',
        'Move your contact details into the body.',
      ],
      fonts: [
        'Standard fonts',
        'We can’t read fonts from the file. Use Arial, Calibri or Georgia to be safe.',
      ],
      fileType: ['File type', 'Use a PDF or DOCX.'],
      fileSize: ['File size', 'Keep it under 5 MB.'],
      headings: ['Standard section headings', 'Use “Experience”, “Education” and “Skills”.'],
    },
    /** The Writing tab: advice for the people who read it, never part of the score. */
    writingNote: 'Advice for the person who reads it. It doesn’t change your score.',
    writing: {
      dates: ['Dates on every job', 'Add a start and end date to:'],
      verbs: ['Points start with what you did', 'Start with a verb, such as “Built” or “Led”:'],
      numbers: ['Points show a result', 'Add a number where you have one:'],
      firstPerson: ['No “I” or “my”', 'Leave them out:'],
      cliches: ['No empty phrases', 'Show it with a result instead of:'],
      longBullets: ['Points are short', 'Keep each under 35 words:'],
      length: ['A good length', 'Aim for 250 to 1,200 words. Yours has {words}.'],
      stuffed: ['No keyword repeated too often', 'Use each up to 4 times:'],
    },
    writingUnknown: {
      dates: 'We found no job titles under “Experience” to check.',
      points: 'We found no points under “Experience” to check.',
    },
    uncheckedTitle: 'What we can’t check',
    unchecked: {
      fonts: 'Your fonts. Arial, Calibri or Georgia are safe.',
      headerPdf: 'Whether a PDF’s contact details sit in a page header. Keep them in the body.',
      employer: 'How one employer’s system is set up, or how it ranks people.',
    },
    sections: {
      contact: 'Contact',
      summary: 'Summary (optional)',
      experience: 'Experience',
      education: 'Education',
      skills: 'Skills',
    },
    sectionState: { found: 'Found', missing: 'Missing', unusual: 'Unusual heading' },
    points: '+{points}',
    fix: {
      keyword: [
        'Add “{term}”, if you have it',
        'The job post asks for it, and an ATS searches for it.',
        '{where}',
      ],
      layout: ['{name}', 'An ATS may skip or scramble this text.', '{fix}'],
      section: [
        'Add a “{name}” section',
        'An ATS files your résumé by its sections.',
        'Use the heading “{name}”.',
      ],
      unusual: [
        'Rename your “{name}” heading',
        'An ATS looks for standard headings.',
        'Call it “{name}”.',
      ],
      contact: [
        'Add your {what}',
        'Recruiters reach you from what the ATS finds.',
        'Put it at the top of the page, not in the header.',
      ],
    },
    email: 'email address',
    phone: 'phone number',
    getStarted: 'Get started free',
    again: 'Check another version',
    limitTitle: 'You’ve used your 3 free checks.',
    limitLine:
      'Sign up free to keep checking, and to let your deputy tailor your résumé for each job.',
    haveAccount: 'Already have an account?',
    signIn: 'Sign in',
    checksEyebrow: 'What gets checked',
    checksTitle: 'What your deputy checks',
    checksLine: 'The common things that stop software, or a busy recruiter, from reading a résumé.',
    checks: [
      { title: 'Keywords', line: 'The job’s skills and titles, and which ones your résumé has.' },
      {
        title: 'Layout',
        line: 'Columns, tables, text boxes and images that an ATS can scramble or skip.',
      },
      { title: 'Sections', line: 'Experience, education and skills, under headings an ATS knows.' },
      {
        title: 'Contact details',
        line: 'Your name, email, phone and LinkedIn, where an ATS can find them.',
      },
      { title: 'Dates', line: 'Whether each job has its dates, in a clear format.' },
    ],
    howTitle: 'From your résumé to your fixes',
    howEyebrow: 'How it works',
    howLine: 'Three steps, start to finish.',
    how3: [
      {
        label: 'Step 1',
        title: 'Drop your résumé',
        line: 'A PDF or Word file, up to 5 MB. Your deputy pulls out its text, the way an ATS does.',
        chips: ['PDF or DOCX', 'Up to 5 MB'],
      },
      {
        label: 'Step 2',
        title: 'Paste a job post (optional)',
        line: 'Add the job you want, and your deputy matches its keywords to your résumé.',
        chips: ['Match score', 'Honest keywords'],
      },
      {
        label: 'Step 3',
        title: 'See it, then fix it',
        line: 'See your résumé the way an ATS reads it, and the fixes that matter most first.',
        chips: ['What the ATS sees', 'Top 3 fixes'],
      },
    ],
    /** The steps' little scenes (decorative). */
    howScenes: {
      file: 'resume.pdf',
      read: 'Text pulled out',
      job: 'AI Engineer',
      sees: 'As an ATS reads it',
      lines: ['Sam Example', 'Experience', 'Expertise', 'Education'],
      unusual: 'Unusual heading',
    },
    moreTitle: 'Your deputy can do more',
    moreEyebrow: 'After the check',
    moreLine:
      'This checker is one small job. Sign up free and your deputy does the rest of the hunt.',
    more: [
      {
        title: 'Finds jobs that fit',
        line: 'Reads the careers pages you give it and keeps the best roles at each company.',
      },
      {
        title: 'Tailors your résumé',
        line: 'A version for each job, with its ATS score. Only skills you really have.',
      },
      {
        title: 'Fills in applications',
        line: 'Your deputy fills the form. You check it and click Submit.',
      },
    ],
    moreScenes: {
      kept: 'Kept for you',
      top: 'Top 3 roles',
      tailored: 'Tailored',
      submit: 'Submit',
    },
    moreLink: 'See all features',
    faqTitle: 'Questions',
    faq: [
      [
        'What is an ATS?',
        'An applicant tracking system is the software many employers use to collect applications. It reads your résumé into fields and lets recruiters search it by keyword. Workday, Greenhouse, Lever and iCIMS are common ones. A résumé it can’t read well may never be seen, so check it before you apply.',
      ],
      [
        'Is my résumé uploaded or stored?',
        'No. It’s read on your device, in your browser. Nothing in it is sent to us or kept.',
      ],
      [
        'Why do checkers give different scores?',
        'Each checker picks a job’s keywords and weighs them its own way, and employers’ systems differ too. Use the score to compare versions of your own résumé.',
      ],
      [
        'Does a high score get me interviews?',
        'No checker can promise that. A good score means an ATS reads your résumé correctly and finds the job’s keywords in it. People still decide who to interview.',
      ],
      [
        'Should I add keywords I don’t have?',
        'No. Mark them “I don’t” and we won’t suggest them. Add only skills you really have.',
      ],
      [
        'What score should I aim for?',
        '75 or more: an ATS reads your résumé well and finds most of the job’s keywords. From 50 to 74, a few fixes will help. Under 50, start with the fixes at the top of your report. It’s our own score, so no employer sees it.',
      ],
      [
        'PDF or Word: which is better?',
        'Both work with most systems. We look for columns, tables and images in either one. Whichever you send, export it from Word or Google Docs, not as a scan.',
      ],
      [
        'Is it free?',
        'Yes: 3 checks without an account, and unlimited checks with a free account.',
      ],
    ],
  },
  /**
   * #773: the free cover letter page (`/cover-letter`): no AI, made on the device from the résumé
   * and the job post (lib/cover-letter-draft.ts). Each tone's sentences have `{slots}`; a sentence
   * whose fact the résumé or post lacks is left out, and what only the person knows is a `[gap]`.
   */
  /** #773, #602, #561: what each free tool keeps, where and for how long; Clear my data wipes it. */
  /** #602: under each free tool's result, the other two, so one leads to the next. */
  toolLinks: {
    label: 'More free tools',
    title: 'Keep going',
    ats: { name: 'ATS checker', line: 'See how an ATS reads your résumé against the job.' },
    letter: { name: 'Cover letter', line: 'Write the letter for this job from your résumé.' },
    resume: {
      name: 'Résumé templates',
      line: 'Put your résumé in one of {templates} ATS-safe designs.',
    },
  },
  toolPrivacy: {
    label: 'Your privacy',
    ats: 'Your résumé and the job post never leave this tab.',
    coverLetter: 'Your résumé, the job post and your letter never leave this tab.',
    resume: 'Your résumé never leaves this tab.',
    clear: 'Clear my data',
    cleared: 'Cleared from this tab',
  },
  /**
   * #602: the free résumé templates page (`/resume-templates`), no AI, in the ATS checker's look.
   * What is said of the templates here, in `toolLinks` and in `coverLetterPage` has slots filled
   * from the templates themselves (lib/template-words.ts, #943): never a count or a name typed.
   */
  resumeTemplatesPage: {
    tabTitle: 'Free ATS résumé templates',
    metaDescription:
      'Free ATS-friendly résumé templates. Drop your résumé, pick one of {templates} designs and download a PDF or Word file. Nothing is uploaded.',
    eyebrow: 'Free résumé templates',
    titleLines: ['A clean résumé in a minute.', 'Built for an ATS.'],
    subline:
      'Drop your résumé and your deputy lays it out in a template an ATS reads well. Or start from a sample and make it yours.',
    trust: ['Free', 'No signup', 'Stays on your device'],
    deputy: {
      idle: ['Drop your résumé, or try a sample.', 'Ready'],
      reading: ['Reading the file…', 'Reading'],
      ready: ['Got it. Now pick a design.', 'Résumé in'],
      done: ['Here it is. Edit anything.', 'Laid out'],
      problem: ['I couldn’t read that one.', 'Stuck'],
      working: ['Laying it out…', 'Working'],
    },
    stepResume: 'Your résumé',
    drop: 'Drop your résumé here or',
    browse: 'browse',
    dropHint: 'PDF or DOCX, up to 5 MB.',
    reading: 'Reading your résumé…',
    remove: 'Remove {file}',
    onDevice: 'Read on your device. Never uploaded or stored.',
    stepDesign: 'Pick a template below',
    stepDesignLine: 'Drop your résumé first, then press Use on any of the {templates} below.',
    needFile: 'Drop your résumé first, then press Use on a template.',
    stepDesignMine: 'Press Use on any of the {templates}, and your résumé opens in it.',
    seeTemplates: 'See the {templates} templates',
    designLabel: 'Design',
    designs: {
      proven: {
        name: 'Proven',
        line: 'A popular open-source layout. Serif, dense, dates on the right.',
      },
      banner: { name: 'Banner', line: 'A bold green header band with your name in white.' },
      edge: { name: 'Edge', line: 'A blue edge, Skills first, as chips. For technical roles.' },
      timeline: { name: 'Timeline', line: 'Dates in a rail beside each role. For long careers.' },
      executive: {
        name: 'Executive',
        line: 'Centred, serif and ruled, in navy. For senior roles.',
      },
      fresh: { name: 'Fresh', line: 'Coral labels, Education first. For graduates.' },
    },
    note: 'Free, no sign-up. Nothing leaves your device.',
    /** Under the tool, until a template is open: the templates, each with the sample. */
    galleryLabel: 'The templates',
    galleryLine:
      'Use one with your own résumé, or download its sample to edit in Word. Each scores 100 in our own ATS checker, read from its PDF.',
    galleryUse: 'Use {design}',
    galleryUseShort: 'Use',
    galleryFile: 'Download the {design} sample as {format}',
    galleryWord: 'Word',
    galleryPdf: 'PDF',
    /** Each template's score from our own ATS checker, read back from its stored PDF. */
    galleryScore: 'ATS {score}',
    word: 'Download Word',
    previewLabel: 'Your résumé',
    editLabel: 'Edit the text',
    editHint:
      'A line in capitals starts a section. A line starting with • is a bullet. Skills read best as “Group: items”.',
    fromSample: 'This is a sample. Replace it with your own details before you send it.',
    /** #912: what the reader could not do with the person's file, until they put it right. */
    readProblems: {
      sections:
        'We couldn’t read your sections well. In “Edit the text”, put each section’s name on its own line in capitals, like EXPERIENCE, and move anything in the wrong place.',
      name: 'We couldn’t find your name. Write it on the first line of “Edit the text”.',
    },
    print: 'Download PDF',
    printHint: 'In the print window, choose “Save as PDF”.',
    startAgain: 'Start again',
    letterLink: 'Write a matching cover letter',
    /** Made-up people (synthetic data only), one per industry, to start from without a file. */
    /** #602: each template's own made-up person in a different role (synthetic data only). */
    roleSamples: {
      proven: [
        'Sam Example',
        'Software Development Engineer II',
        'sam@example.com | +1 555 0120 | Seattle, WA | github.com/sam-example | linkedin.com/in/sam-example',
        'SUMMARY',
        'Software engineer with 6 years building high-traffic services in Java and TypeScript. I own features end to end, from design review to on-call, and like making slow systems fast.',
        'EXPERIENCE',
        'Software Development Engineer II, Example Commerce',
        'Seattle, WA | Apr 2022 – Present',
        '• Designed the checkout pricing service in Java and Spring Boot, handling 18,000 requests a second at p99 under 40 ms.',
        '• Cut cloud costs by $410,000 a year by moving batch jobs from always-on servers to AWS Lambda and SQS.',
        '• Led a team of five to rebuild the cart in TypeScript and React, raising conversion by 3.2%.',
        '• Wrote the design docs and load tests used in 12 launches, with no customer-facing incident.',
        '• Built a feature-flag service that lets 30 teams release safely and roll back in seconds.',
        '• Ran the on-call rotation for 9 engineers and cut pages by 45% with better alerts and runbooks.',
        'Software Engineer, Sample Payments',
        'Remote | Jul 2019 – Mar 2022',
        '• Built the refunds API in Go and PostgreSQL, processing $90 million a month.',
        '• Added contract tests and canary releases, taking deploys from weekly to 20 a day.',
        '• Mentored three new engineers through their first on-call rotations.',
        '• Rewrote the ledger reconciliation job, finding $1.1 million in missed transfers.',
        '• Built fraud rules with the risk team that blocked $2 million in bad payments a year.',
        '• Moved the team’s services to Kubernetes, cutting deploy time from 25 to 4 minutes.',
        'Software Engineer Intern, Demo Maps',
        'Austin, TX | May 2018 – Aug 2018',
        '• Shipped a caching layer in Redis that halved tile load times.',
        '• Added map search suggestions in TypeScript, used by 50,000 people in the first month.',
        'PROJECTS',
        '• Open-source rate limiter (Go): 1,200 GitHub stars, used in production by four companies.',
        '• Personal finance tracker (React, Node.js, PostgreSQL): 2,500 monthly users; built and run on a $10 monthly budget.',
        'SKILLS',
        'Languages: Java, TypeScript, Go, Python, SQL',
        'Systems: AWS, Kubernetes, Kafka, PostgreSQL, Redis',
        'Practices: system design, testing, code review, observability',
        'CERTIFICATIONS',
        'AWS Certified Developer – Associate, 2023',
        'EDUCATION',
        'B.S. Computer Science, State University',
        '2015 – 2019',
      ],
      banner: [
        'Ava Sample',
        'AI Engineer',
        'ava@example.com | +1 555 0121 | San Francisco, CA | github.com/ava-sample | linkedin.com/in/ava-sample',
        'SUMMARY',
        'AI engineer with 5 years taking machine learning and LLM features from prototype to production. I measure everything, keep models cheap to run and ship features people trust.',
        'EXPERIENCE',
        'AI Engineer, Example Labs',
        'San Francisco, CA | Jan 2023 – Present',
        '• Built a retrieval-augmented support assistant in Python and LangChain that resolves 41% of tickets without a human.',
        '• Designed an evaluation suite of 2,000 graded cases, catching regressions before each of 30 model updates.',
        '• Cut inference cost by 63% with prompt caching, batching and a smaller fine-tuned model for routine requests.',
        '• Added guardrails and red-team tests that reduced unsafe answers to under 0.1%.',
        '• Partnered with product and legal to write the team’s responsible AI review, used for every launch.',
        '• Built streaming responses and tool calling into the assistant, cutting average reply time to 1.8 seconds.',
        'Machine Learning Engineer, Sample Retail',
        'Remote | Jun 2020 – Dec 2022',
        '• Trained a demand forecasting model in PyTorch that cut stock-outs by 18% across 300 stores.',
        '• Built the feature store and training pipelines on AWS SageMaker and Airflow.',
        '• Cut model training time from 6 hours to 70 minutes with distributed training on GPUs.',
        '• Wrote the team’s guide to reproducible experiments, adopted by 15 data scientists.',
        '• Served models behind FastAPI with p95 latency under 80 ms.',
        '• Set up model monitoring that alerts on data drift within an hour.',
        '• Ran weekly experiment reviews with product managers to decide which models to ship.',
        'Data Analyst, Demo Health',
        'Boston, MA | Jul 2019 – May 2020',
        '• Automated weekly reporting in Python and SQL, saving 10 analyst hours a week.',
        'PROJECTS',
        '• Open-source LLM eval toolkit: 900 GitHub stars; talk at a regional Python conference, 2024.',
        '• Paper: “Cheap and careful: routing LLM requests by difficulty”, workshop on efficient AI, 2024.',
        'SKILLS',
        'AI: LLMs, RAG, fine-tuning, embeddings, evaluation, PyTorch',
        'Engineering: Python, TypeScript, FastAPI, Docker, Kubernetes',
        'Data: SQL, Spark, Airflow, vector databases, AWS',
        'CERTIFICATIONS',
        'AWS Certified Machine Learning – Specialty, 2023',
        'EDUCATION',
        'M.S. Computer Science (Machine Learning), State University',
        '2017 – 2019',
      ],
      edge: [
        'Leo Demo',
        'Senior DevOps Engineer',
        'leo@example.com | +1 555 0122 | Denver, CO | github.com/leo-demo | linkedin.com/in/leo-demo',
        'SUMMARY',
        'DevOps engineer with 7 years building cloud platforms that let teams ship safely every day. I automate the boring parts and make incidents rare and short.',
        'SKILLS',
        'Cloud: AWS, Azure, Terraform, CloudFormation',
        'Containers: Kubernetes, Docker, Helm, Argo CD',
        'Delivery: GitHub Actions, Jenkins, canary releases',
        'Observability: Prometheus, Grafana, OpenTelemetry, Datadog',
        'EXPERIENCE',
        'Senior DevOps Engineer, Example Cloud',
        'Denver, CO | Feb 2021 – Present',
        '• Built the internal platform on Kubernetes and Argo CD used by 40 teams, from 3 deploys a week to 150 a day.',
        '• Wrote Terraform modules for 600 AWS accounts with policy checks that blocked 200 risky changes a quarter.',
        '• Cut mean time to recovery from 2 hours to 18 minutes with runbooks, alerts and automated rollbacks.',
        '• Saved $1.2 million a year by right-sizing clusters and moving workloads to spot instances.',
        '• Led the response to 25 major incidents and wrote blameless reviews that fixed root causes.',
        '• Taught monthly workshops on Terraform and Kubernetes for 120 developers.',
        'DevOps Engineer, Sample Media',
        'Remote | Mar 2018 – Jan 2021',
        '• Moved 80 services from virtual machines to containers with zero customer downtime.',
        '• Built self-service database provisioning, cutting wait time from 3 days to 10 minutes.',
        '• Added secret scanning and image signing to every pipeline, passing two SOC 2 audits.',
        '• Built CI pipelines in GitHub Actions that run 9,000 tests in under 10 minutes.',
        '• Set up centralized logging and tracing with OpenTelemetry for 80 services.',
        '• Wrote the company’s first disaster recovery plan and tested it every quarter.',
        '• Cut build times from 40 to 12 minutes with caching and parallel test runs.',
        'Systems Administrator, Demo University',
        'Boulder, CO | Jun 2016 – Feb 2018',
        '• Automated server setup with Ansible for 300 lab machines.',
        '• Ran backups and restores for 40 TB of research data with zero data loss.',
        'EDUCATION',
        'B.S. Information Technology, State University',
        '2012 – 2016',
        'CERTIFICATIONS',
        'AWS Certified Solutions Architect – Professional, 2023',
        'Certified Kubernetes Administrator (CKA), 2022',
      ],
      timeline: [
        'Mia Test',
        'Senior Data Scientist',
        'mia@example.com | +1 555 0123 | Chicago, IL | github.com/mia-test | linkedin.com/in/mia-test',
        'SUMMARY',
        'Data scientist with 6 years turning messy data into decisions. I design experiments, build models that ship and explain results so leaders act on them.',
        'EXPERIENCE',
        'Senior Data Scientist, Example Streaming',
        'Chicago, IL | May 2022 – Present',
        '• Built a recommendation model in Python and XGBoost that lifted watch time by 7% for 12 million users.',
        '• Designed the A/B testing framework used for 200 experiments a year, with guardrails against false wins.',
        '• Forecast subscriber churn three months ahead, guiding a retention campaign that saved $3 million.',
        '• Built a pricing elasticity model that guided a plan change worth $5 million in new revenue.',
        '• Mentored four junior data scientists and set up weekly model review sessions.',
        '• Moved the team’s training jobs to Spark and Databricks, cutting run times from 9 hours to 50 minutes.',
        'Data Scientist, Sample Insurance',
        'Remote | Aug 2019 – Apr 2022',
        '• Created a claims fraud model that flagged $8 million in suspicious claims in its first year.',
        '• Built dashboards in Tableau and SQL used weekly by 60 managers.',
        '• Built a customer lifetime value model used to set marketing budgets of $20 million.',
        '• Presented results monthly to the leadership team in plain language.',
        '• Taught a 6-week Python course for 25 analysts.',
        '• Automated monthly loss reserving reports, saving actuaries 30 hours a month.',
        'Data Analyst, Demo Bank',
        'Milwaukee, WI | Jun 2018 – Jul 2019',
        '• Cleaned and joined 14 data sources into one customer view in SQL.',
        'SKILLS',
        'Modelling: regression, classification, time series, causal inference',
        'Tools: Python, pandas, scikit-learn, XGBoost, PyTorch, SQL',
        'Data: Snowflake, dbt, Spark, Tableau, Looker',
        'EDUCATION',
        'M.S. Statistics, State University',
        '2016 – 2018',
        'B.S. Mathematics, State College',
        '2012 – 2016',
      ],
      executive: [
        'Jordan Example',
        'Engineering Manager',
        'jordan@example.com | +1 555 0124 | New York, NY | linkedin.com/in/jordan-example',
        'SUMMARY',
        'Engineering manager with 11 years in software and 5 leading teams. I grow engineers, set clear goals and deliver large projects on time without burning people out.',
        'EXPERIENCE',
        'Engineering Manager, Example Fintech',
        'New York, NY | Mar 2021 – Present',
        '• Lead three teams of 22 engineers owning payments, ledgers and fraud, serving 4 million customers.',
        '• Delivered a new card platform two weeks early, now processing $1.5 billion a year.',
        '• Raised engagement scores from 68 to 84 by fixing on-call load and creating clear career paths.',
        '• Hired 14 engineers and promoted 6, including two into management.',
        '• Set quarterly OKRs with product and design partners, hitting 85% of key results over two years.',
        '• Cut critical incidents by 60% by funding reliability work and clear service ownership.',
        '• Managed a $4 million yearly budget for people, vendors and cloud costs.',
        'Senior Software Engineer and Tech Lead, Sample Health',
        'Remote | Jan 2017 – Feb 2021',
        '• Led the rebuild of the patient portal in React and Node.js for 900,000 users.',
        '• Led the move to cloud hosting on AWS, cutting hosting costs by 35%.',
        '• Coached the team through a SOC 2 audit with no major findings.',
        '• Introduced design reviews and incident reviews adopted across 10 teams.',
        '• Mentored eight engineers, four of whom became senior engineers.',
        '• Owned the API used by 30 partner hospitals, with 99.99% uptime over two years.',
        '• Ran hiring loops for the platform group, interviewing 120 candidates.',
        'Software Engineer, Demo Logistics',
        'Newark, NJ | Jun 2013 – Dec 2016',
        '• Built route planning services in Java that cut fuel costs by 9%.',
        '• Wrote the first automated test suite for the dispatch system, cutting release bugs by half.',
        'SKILLS',
        'Leadership: hiring, coaching, roadmaps, performance reviews, budgeting',
        'Technical: system design, Java, TypeScript, AWS, payments',
        'Delivery: agile planning, OKRs, incident management',
        'EDUCATION',
        'B.S. Computer Engineering, State University',
        '2009 – 2013',
        'CERTIFICATIONS',
        'Leadership program, State University School of Business, 2022',
      ],
      fresh: [
        'Riya Sample',
        'Software Engineer (New Graduate)',
        'riya@example.com | +1 555 0125 | Atlanta, GA | github.com/riya-sample | linkedin.com/in/riya-sample',
        'SUMMARY',
        'Computer science graduate who loves building things people use. Two internships, a hackathon win and a habit of writing tests before I am asked.',
        'EDUCATION',
        'B.S. Computer Science, State University',
        '2021 – 2025',
        'GPA 3.8. Courses: data structures, algorithms, operating systems, databases, machine learning.',
        'EXPERIENCE',
        'Software Engineer Intern, Example Social',
        'Atlanta, GA | May 2024 – Aug 2024',
        '• Built a notification settings page in React and TypeScript used by 2 million people.',
        '• Wrote 140 unit and end-to-end tests, raising the team’s coverage from 61% to 78%.',
        '• Fixed a slow database query in PostgreSQL, cutting page load time by 1.4 seconds.',
        '• Joined design reviews and wrote my first design doc, for a feature now used by 400,000 people a week.',
        'Software Engineer Intern, Sample Travel',
        'Remote | Jun 2023 – Aug 2023',
        '• Added flight price alerts with Python and AWS Lambda, sending 50,000 emails a day.',
        '• Paired daily with a senior engineer and shipped code to production in my first week.',
        '• Presented the project to 80 engineers at the intern demo day.',
        '• Wrote integration tests with pytest and moto that caught two pricing bugs before launch.',
        '• Documented the alert service so the team could run it after my internship ended.',
        'PROJECTS',
        '• Study buddy app (React Native, Firebase): 3,000 student users at my university.',
        '• Hackathon winner, State University Hack 2024: a campus bus tracker built in 24 hours.',
        '• Teaching assistant, data structures (two semesters): led weekly labs for 60 students.',
        '• Open-source contributor: 12 merged pull requests to a popular React component library.',
        'SKILLS',
        'Languages: Python, Java, TypeScript, C++, SQL',
        'Tools: React, Node.js, Git, Docker, AWS',
        'Practices: testing, code review, agile',
        'CERTIFICATIONS',
        'AWS Certified Cloud Practitioner, 2024',
      ],
    },
    /** The role each template's sample shows, on its gallery card. */
    roles: {
      proven: 'Software engineer (SDE)',
      banner: 'AI engineer',
      edge: 'DevOps and cloud engineer',
      timeline: 'Data scientist',
      executive: 'Engineering manager',
      fresh: 'New graduate software engineer',
    },
    featuresEyebrow: 'Why they work',
    featuresTitle: 'Made for an ATS, and for people',
    featuresLine: 'The same rules the ATS checker checks, built into every design.',
    features: [
      { title: 'One column', line: 'Read top to bottom, the way every ATS reads.' },
      { title: 'Standard headings', line: 'Experience, Education, Skills: words an ATS knows.' },
      { title: 'Real text', line: 'No tables, text boxes or images to scramble.' },
      { title: 'Common fonts', line: 'Arial, Calibri or Georgia, on any computer.' },
    ],
    featureGlyphs: ['▤', '§', 'T', 'Aa'],
    howEyebrow: 'How it works',
    howTitle: 'From your résumé to a clean PDF',
    howLine: 'Three steps, start to finish.',
    how3: [
      {
        label: 'Step 1',
        title: 'Drop your résumé',
        line: 'A PDF or Word file, up to 5 MB, read on your device. Or start from a sample.',
        chips: ['PDF or DOCX', 'Never uploaded'],
      },
      {
        label: 'Step 2',
        title: 'Pick a design',
        line: '{templateNames}. Switch any time; your words stay.',
        chips: ['{templates} designs', 'ATS-safe'],
      },
      {
        label: 'Step 3',
        title: 'Edit, then download',
        line: 'Change any line and see it at once. Then save it as a PDF.',
        chips: ['Live preview', 'One-page PDF'],
      },
    ],
    howScenes: {
      file: 'resume.pdf',
      read: 'Text pulled out',
      name: 'Sam Example',
      heading: 'EXPERIENCE',
    },
    /** The deputy's log while he lays the résumé out, with its own findings. */
    log: {
      label: 'What your deputy is doing',
      read: 'Read {lines} lines from your résumé',
      sample: 'Opened the sample résumé',
      name: 'Found the name: {name}',
      contact: 'Found {count} contact details',
      sections: 'Found {count} sections: {names}',
      entries: 'Found {entries} entries and {bullets} bullets',
      layout: 'Laid it out in {design}',
    },
    thinkEyebrow: 'Inside your deputy',
    thinkTitle: 'How your deputy builds your résumé',
    thinkLine:
      'He finds the parts of your résumé and puts each where an ATS looks. Here’s an example.',
    think: [
      {
        label: 'Reads',
        title: 'Your résumé’s text',
        items: [
          'SAM EXAMPLE',
          'sam@example.com · Austin, TX',
          'WORK HISTORY',
          '- Built the tracking API…',
        ],
      },
      {
        label: 'Picks out',
        title: 'Its parts',
        items: [
          'Name: Sam Example',
          'Contact: email and city',
          'Section: Work history, 2 roles',
          '4 bullets, 2 date ranges',
        ],
      },
      {
        label: 'Lays out',
        title: 'A clean template',
        items: [
          'The name in your design',
          'Standard headings an ATS knows',
          'Dates on their own line',
          'One column of real text',
        ],
      },
    ],
    thinkNote: 'Your words, rearranged on your device. Nothing added, nothing sent.',
    moreEyebrow: 'After the template',
    moreTitle: 'Your deputy can do more',
    moreLine:
      'A clean résumé is the base. Sign up free and your deputy tailors it to every job it finds.',
    more: [
      {
        title: 'Tailored to each job',
        line: 'One version per job, led by the skills it asks for. Never a skill you don’t have.',
      },
      {
        title: 'Scored before you send',
        line: 'Each version gets its ATS match score, so you know where you stand.',
      },
      {
        title: 'Jobs to send it to',
        line: 'Reads the careers pages you give it and keeps the best roles at each company.',
      },
    ],
    moreScenes: {
      top: 'Top 3 roles',
      tailored: 'Tailored',
      submit: 'Submit',
      versions: ['Acme', 'Globex', 'Initech'],
    },
    moreLink: 'See all features',
    getStarted: 'Get started free',
    faqTitle: 'Questions',
    faq: [
      [
        'Are these templates ATS-friendly?',
        'Yes. One column, standard headings, real text and common fonts: what an ATS reads best. Check the result with our free ATS checker.',
      ],
      [
        'Is my résumé uploaded or stored?',
        'No. The file is read in your browser and the template is made there. Nothing is sent to us or kept after you close the page.',
      ],
      [
        'Does it use AI or change my words?',
        'No. Your deputy only lays out the words your résumé already has. You can edit any line yourself.',
      ],
      [
        'Which design should I pick?',
        '{proven} and {banner} suit any field. {edge} is made for technical roles, {timeline} for long careers, {executive} for senior roles and {fresh} for graduates.',
      ],
      ['How do I get a PDF?', 'Click Download PDF, then choose “Save as PDF” in the print window.'],
      ['Is it free?', 'Yes, with no limit and no account.'],
    ],
  },
  coverLetterPage: {
    /** The tab's title (App adds " · JobDeputy"). */
    tabTitle: 'Free cover letter maker: a letter from the job post, no AI',
    metaDescription:
      'Free cover letter maker. The job post, and your résumé if you add it, become a letter that names the role, shows the skills the job asks for and leaves the rest for you. Made on your device, never uploaded.',
    eyebrow: 'Free cover letter',
    titleLines: ['A cover letter in a minute.', 'True to your résumé.'],
    subline:
      'Your deputy writes it from the job post: the role and the skills they ask for. Add your résumé and it quotes your own lines that prove them. You finish it.',
    trust: ['Free', 'Stays on your device'],
    deputy: {
      idle: ['Hand me your résumé and the job.', 'Ready'],
      reading: ['Reading the file…', 'Reading'],
      ready: ['Got it. Now the job post.', 'Résumé in'],
      done: ['Here’s your draft. Fill the gaps.', 'Draft ready'],
      limit: ['Sign up free and I’ll keep writing.', 'Free letters used'],
      problem: ['I couldn’t read that one.', 'Stuck'],
      working: ['Writing your letter…', 'Working'],
    },
    stepResume: 'Your résumé (optional)',
    drop: 'Drop your résumé here or',
    browse: 'browse',
    dropHint: 'PDF or DOCX. Optional: without it, blanks for you to fill.',
    reading: 'Reading your résumé…',
    remove: 'Remove {file}',
    onDevice: 'Read on your device. Never uploaded or stored.',
    stepJob: 'The job post',
    jobPlaceholder: 'Paste the whole post: the title, the company and what they ask for.',
    jobNeeded: 'Paste the job post, so the letter can name the role and its skills.',
    /** Under the tool card: the letter's design, changed in the templates below. */
    stepTone: 'Pick a tone',
    stepTemplate: 'Pick a template below',
    templateNow:
      'Your letter uses {design}. Press Use on any of the {templates} below to change it.',
    seeTemplates: 'See the {templates} templates',
    make: 'Write my letter',
    freeNote: '3 free letters. Then sign up free to keep going.',
    left: { one: '1 free letter left', other: '{count} free letters left' },
    /** Fixes for what was read, kept when the tone changes. */
    companyLabel: 'Company',
    roleLabel: 'Role',
    toneLabel: 'Tone',
    tones: {
      formal: {
        name: 'Formal',
        line: 'Classic and measured: for banks, law, government and big companies.',
        opening:
          'I am writing to apply for the {role} position at {company}. My experience matches what the role asks for, and I would welcome the chance to contribute.',
        openingPost:
          'I am writing to apply for the {role} position at {company}, and I would welcome the chance to contribute.',
        current: 'In my current role as {title}, I work on much of what this position involves.',
        currentPlain: 'I currently work as {title}.',
        skill: 'For {skill}, my résumé shows that I {evidence}.',
        skillsListed: 'I also bring experience with {skills}.',
        gap: '{skill}',
        closing:
          'Thank you for considering my application. I would welcome the opportunity to discuss how I could contribute to {company}.',
      },
      warm: {
        name: 'Warm',
        line: 'Friendly, still professional: for start-ups and people-first teams.',
        opening:
          'I was excited to see the {role} role at {company}, and I would love to be part of the team.',
        openingPost:
          'I was excited to see the {role} role at {company}, and I would love to be part of the team.',
        current:
          'Right now I work as {title}, and I enjoy exactly the kind of work this role describes.',
        currentPlain: 'Right now I work as {title}.',
        skill: 'You’re looking for {skill}: I {evidence}.',
        skillsListed: 'I’m also at home with {skills}.',
        gap: '{skill}',
        closing:
          'Thank you for reading. I’d be glad to talk about what I could bring to {company}.',
      },
      short: {
        name: 'Short',
        line: 'Three short paragraphs: for forms with a word limit, or a quick email.',
        opening: 'I’m applying for the {role} role at {company}.',
        openingPost: 'I’m applying for the {role} role at {company}.',
        current: 'I currently work as {title}.',
        currentPlain: 'I currently work as {title}.',
        skill: 'For {skill}, I {evidence}.',
        skillsListed: 'I also work with {skills}.',
        gap: '{skill}',
        closing: 'Thank you for your time. I’d welcome a conversation.',
      },
    },
    /** What's shown where only the person can write it. */
    gaps: {
      company: '[the company]',
      role: '[the role]',
      skill: '[How you’ve used {skill}, or how you’re learning it]',
      /** With no résumé: one blank per skill the post asks for. Slot: {skill}. */
      fromPost: '[Where you’ve used {skill}: one result, with a number]',
      name: '[Your name]',
    },
    designLabel: 'Design',
    /** #773, #602: the shared designs (packages/shared document-designs.ts). */
    designs: {
      proven: {
        name: 'Proven',
        line: 'A popular open-source layout. Serif, dense, dates on the right.',
      },
      banner: { name: 'Banner', line: 'A bold green header band with your name in white.' },
      edge: { name: 'Edge', line: 'A blue edge, Skills first, as chips. For technical roles.' },
      timeline: { name: 'Timeline', line: 'Dates in a rail beside each role. For long careers.' },
      executive: {
        name: 'Executive',
        line: 'Centred, serif and ruled, in navy. For senior roles.',
      },
      fresh: { name: 'Fresh', line: 'Coral labels, Education first. For graduates.' },
    },
    /** A made-up letter (synthetic data only), the sample in every template's stored files. */
    /** #773: each template's sample letter, from its résumé's made-up person (synthetic data only). */
    sampleLetters: {
      proven: {
        name: 'Sam Example',
        email: 'sam@example.com',
        phone: '+1 555 0120',
        link: 'linkedin.com/in/sam-example',
        company: 'Example Commerce',
        role: 'Software Development Engineer',
        addressee: ['December 1, 2026', 'Hiring Team', 'Example Commerce', 'Seattle, WA'],
        paragraphs: [
          'I am applying for the Software Development Engineer role at Example Commerce. I have spent six years building fast, reliable services in Java and TypeScript, and the way your team talks about checkout speed as a customer promise is exactly the kind of work I want to do next.',
          'In my current role I designed the checkout pricing service in Java and Spring Boot. It handles 18,000 requests a second with p99 latency under 40 ms, and it has run through two holiday peaks without a customer-facing incident. I also cut $410,000 a year in cloud costs by moving batch jobs from always-on servers to AWS Lambda and SQS.',
          'I care as much about how a team ships as what it ships. I wrote the design docs and load tests used in 12 launches, built a feature-flag service that lets 30 teams roll back in seconds, and reduced on-call pages by 45% with better alerts and runbooks. Before that, at Sample Payments, I built a refunds API in Go that processes $90 million a month.',
          'I would welcome the chance to bring the same care for performance, testing and clear design to your team. Thank you for your time and consideration; I look forward to hearing from you.',
        ],
      },
      banner: {
        name: 'Ava Sample',
        email: 'ava@example.com',
        phone: '+1 555 0121',
        link: 'linkedin.com/in/ava-sample',
        company: 'Example Labs',
        role: 'AI Engineer',
        addressee: ['December 1, 2026', 'Hiring Team', 'Example Labs', 'San Francisco, CA'],
        paragraphs: [
          'I am excited to apply for the AI Engineer role at Example Labs. I take machine learning and LLM features from prototype to production, and I measure them carefully so that people can trust what they ship. Your focus on useful, reliable assistants is what drew me to this role.',
          'Most recently I built a retrieval-augmented support assistant in Python that now resolves 41% of tickets without a human. To keep it honest, I designed an evaluation suite of 2,000 graded cases that runs before every model update, and it has caught regressions in each of our last 30 releases.',
          'I also keep AI affordable. By adding prompt caching, batching and a smaller fine-tuned model for routine requests, I cut inference cost by 63% while improving answer quality. Earlier, at Sample Retail, I trained a demand forecasting model in PyTorch that reduced stock-outs by 18% across 300 stores, and I built the pipelines to retrain it every week.',
          'I would love to help your team ship AI features that are useful, safe and cheap to run. Thank you for considering my application; I would be glad to share more about my evaluation work in a conversation.',
        ],
      },
      edge: {
        name: 'Leo Demo',
        email: 'leo@example.com',
        phone: '+1 555 0122',
        link: 'linkedin.com/in/leo-demo',
        company: 'Example Cloud',
        role: 'Senior DevOps Engineer',
        addressee: ['December 1, 2026', 'Hiring Team', 'Example Cloud', 'Denver, CO'],
        paragraphs: [
          'I am applying for the Senior DevOps Engineer role at Example Cloud. For seven years I have built platforms that let engineering teams ship safely every day, and I would like to bring that experience to your growing platform group.',
          'At my current company I built the internal platform on Kubernetes and Argo CD that 40 teams now use. Deploys went from 3 a week to 150 a day, and with runbooks, alerts and automated rollbacks we cut mean time to recovery from 2 hours to 18 minutes. I also saved $1.2 million a year by right-sizing clusters and moving suitable workloads to spot instances.',
          'Security and cost are part of every platform I build. I wrote Terraform modules for 600 AWS accounts with policy checks that block around 200 risky changes each quarter, and I added secret scanning and image signing to every pipeline, which helped us pass two SOC 2 audits without major findings.',
          'I would welcome a conversation about your platform goals and how I could help your teams move faster with fewer incidents. Thank you for your time.',
        ],
      },
      timeline: {
        name: 'Mia Test',
        email: 'mia@example.com',
        phone: '+1 555 0123',
        link: 'linkedin.com/in/mia-test',
        company: 'Example Streaming',
        role: 'Senior Data Scientist',
        addressee: ['December 1, 2026', 'Hiring Team', 'Example Streaming', 'Chicago, IL'],
        paragraphs: [
          'I am writing to apply for the Senior Data Scientist role at Example Streaming. I turn messy data into decisions, and I enjoy explaining results clearly so that teams act on them. Your work on personalisation is a natural fit for what I have been doing for the past six years.',
          'In my current role I built a recommendation model in Python and XGBoost that lifted watch time by 7% for 12 million users. I also designed the A/B testing framework our company now uses for about 200 experiments a year, with guardrails that stop teams from shipping false wins.',
          'Beyond models, I focus on impact. My churn forecast predicts cancellations three months ahead and guided a retention campaign that saved $3 million, and a pricing elasticity model I built informed a plan change worth $5 million in new revenue. I mentor four junior data scientists and run weekly model reviews to keep our work rigorous.',
          'I would be glad to discuss how I could help your teams decide faster and with more confidence. Thank you for considering my application.',
        ],
      },
      executive: {
        name: 'Jordan Example',
        email: 'jordan@example.com',
        phone: '+1 555 0124',
        link: 'linkedin.com/in/jordan-example',
        company: 'Example Fintech',
        role: 'Director of Engineering',
        addressee: ['December 1, 2026', 'Hiring Team', 'Example Fintech', 'New York, NY'],
        paragraphs: [
          'I am applying for the Director of Engineering role at Example Fintech. I have led engineering teams for five years, after six years as an engineer, and I care most about growing people while delivering large projects on time and without burning anyone out.',
          'Today I lead three teams of 22 engineers who own payments, ledgers and fraud for 4 million customers. We delivered a new card platform two weeks early that now processes $1.5 billion a year, and by funding reliability work and clear service ownership we cut critical incidents by 60%.',
          'People are the heart of that work. I have hired 14 engineers and promoted 6, including two new managers, and our engagement scores rose from 68 to 84 after we fixed on-call load and created clear career paths. I set quarterly OKRs with product and design partners, hit 85% of key results over two years, and manage a yearly budget of $4 million.',
          'I would welcome the chance to talk about your plans for the next year and how I could help your organisation grow. Thank you for your time and consideration.',
        ],
      },
      fresh: {
        name: 'Riya Sample',
        email: 'riya@example.com',
        phone: '+1 555 0125',
        link: 'linkedin.com/in/riya-sample',
        company: 'Example Social',
        role: 'Software Engineer',
        addressee: ['December 1, 2026', 'Hiring Team', 'Example Social', 'Atlanta, GA'],
        paragraphs: [
          'I am excited to apply for the Software Engineer role at Example Social. I graduated in computer science this year, and my internship on your notifications team made me sure I want to build products that people use every day.',
          "During that internship I built a notification settings page in React and TypeScript that is now used by 2 million people. I wrote 140 unit and end-to-end tests, raising the team's coverage from 61% to 78%, and I tracked down a slow PostgreSQL query that cut page load time by 1.4 seconds.",
          'Outside work I like building things for real users. My study buddy app has 3,000 students at my university, my team won the State University hackathon with a campus bus tracker built in 24 hours, and as a teaching assistant for data structures I led weekly labs for 60 students. I also earned the AWS Cloud Practitioner certification this year.',
          'I would love to keep learning and shipping with your team. Thank you for considering my application; I hope to talk with you soon.',
        ],
      },
    },
    previewLabel: 'Your letter',
    editLabel: 'Your letter',
    editHint:
      'A blank line starts a new paragraph. Fill every highlighted blank before you send it.',
    /** #943: asked before the letter is written again over the person's own changes. */
    replace: {
      eyebrow: 'Your letter',
      title: 'Replace what you changed?',
      tone: 'A new tone writes the letter again. The changes you typed in it will be lost.',
      again: 'This starts the letter again. The changes you typed in it will be lost.',
      confirm: 'Replace my letter',
      keep: 'Keep my changes',
    },
    /**
     * #943: the check beside the letter (lib/letter-check.ts). Advice, never a score: it asks for a
     * skill or a number only if the person really has it.
     */
    check: {
      title: 'Letter check',
      line: 'Checked on your device as you type. It’s advice: you know your story best.',
      toLookAt: { one: '1 thing to look at', other: '{count} things to look at' },
      nothing: 'Nothing left to look at. Read it once more, then send it.',
      /** Before each row, for screen readers: the tick and the dot are drawn. */
      good: 'Good: ',
      look: 'Look at this: ',
      length: {
        ok: 'Length: {words} words.',
        short:
          'Length: {words} words. We suggest {min} to {max}. Add something only you can say, or pick the Short tone.',
        empty: 'Length: nothing written yet.',
        long: 'Length: {words} words. We suggest {max} at most. Cut what your résumé already says.',
      },
      skills: {
        ok: 'Skills: names {named}.',
        fewShown:
          'Skills: names {count} of the {asked} the post asks for. Your résumé also shows {others}.',
        few: 'Skills: names {count} of the {asked} the post asks for. If you’ve really used {others}, say where.',
      },
      names: {
        ok: 'Names: the company and the role are both there.',
        company: 'Names: the letter doesn’t say {company}.',
        role: 'Names: the letter doesn’t say which role: {role}.',
        both: 'Names: the letter doesn’t say {company} or the role, {role}.',
        oldCompany: 'Names: the letter still says {old} somewhere. Is that meant to be {company}?',
      },
      number: {
        ok: 'Proof: there’s a number in it. Make sure it’s one you can explain.',
        none: 'Proof: no number yet. If you have a real one, like people helped or hours saved, add it. If not, leave it.',
      },
      blanks: {
        ok: 'Blanks: none left.',
        left: {
          one: 'Blanks: 1 left to fill in before you send it.',
          other: 'Blanks: {count} left to fill in before you send it.',
        },
      },
    },
    honesty:
      'Your deputy only writes about skills your résumé shows, using your own lines. Everything else is yours to fill in.',
    copyText: 'Copy text',
    copied: 'Copied',
    print: 'Download PDF',
    printHint: 'Opens your browser’s print window: choose “Save as PDF”.',
    startAgain: 'Write another letter',
    limitTitle: 'You’ve used your 3 free letters.',
    limitLine:
      'Sign up free to keep writing letters, and to let your deputy tailor your résumé and letter for each job.',
    getStarted: 'Get started free',
    haveAccount: 'Already have an account?',
    signIn: 'Sign in',
    signupSmall: 'Free to start · No card needed',
    /** From the ATS checker's report (#773: the same résumé and post carried across). */
    fromAts: 'Write a cover letter for this job',
    /** Under the tool, until a letter is written: a faded example of one. */
    sampleLabel: 'What you’ll get',
    galleryLabel: 'The templates',
    galleryLine: 'Pick one for your letter, or download its sample to edit in Word.',
    galleryUse: 'Use {design}',
    galleryUseShort: 'Use',
    galleryFile: 'Download the {design} sample as {format}',
    galleryWord: 'Word',
    galleryPdf: 'PDF',
    word: 'Download Word',
    /** The deputy's log while he writes, with this résumé's and post's own findings. */
    log: {
      label: 'What your deputy is doing',
      read: 'Read {words} words from your résumé',
      readNone: 'No résumé: wrote it from the job post, with blanks for your experience',
      role: 'Found the role: {role}',
      roleNone: 'No job title in the post: left a gap',
      company: 'Found the company: {company}',
      companyNone: 'No company in the post: left a gap',
      matched: 'Matched {matched} of {asked} skills the job asks for',
      quoted: 'Backed {count} of them with your own lines',
      gap: 'Left a gap for {skill}: it isn’t on your résumé',
      noGap: 'Every required skill is on your résumé',
      blanks: 'Left {count} blanks for the skills the job asks for',
      tone: 'Wrote it in the {tone} tone',
    },
    /** #943: the page's one "how it works", a worked example. */
    thinkEyebrow: 'How it works',
    thinkTitle: 'How your deputy writes your letter',
    thinkLine: 'Every sentence comes from the job post or your résumé. Here’s an example.',
    think: [
      {
        label: 'Reads',
        title: 'The post and your résumé',
        items: [
          '“Acme is hiring an AI Engineer”',
          'Required: TypeScript, AWS, Kubernetes',
          '“Built the tracking API in TypeScript…”',
          '“Moved batch jobs to AWS Lambda…”',
        ],
      },
      {
        label: 'Picks out',
        title: 'What matters for this job',
        items: [
          'Role: AI Engineer',
          'Company: Acme',
          'Proven: TypeScript, AWS',
          'Not on your résumé: Kubernetes',
        ],
      },
      {
        label: 'Writes',
        title: 'A letter that proves it',
        items: [
          'Names the role and Acme first',
          'Quotes your TypeScript line',
          'Leaves [Kubernetes] for you',
          'Signs with your name',
        ],
      },
    ],
    thinkNote:
      'Fixed rules on your device, no AI. Your deputy never claims a skill your résumé doesn’t show.',
    /** #943: a letter's four hard lines, each two ways. Made-up examples; the blanks are yours. */
    linesEyebrow: 'Say it better',
    linesTitle: 'Weak line, stronger line',
    linesLine: 'Made-up examples. The brackets are for your own facts.',
    weak: 'Weak',
    stronger: 'Stronger',
    lines: [
      {
        title: 'The opening',
        weak: 'I am writing to express my interest in the position you advertised.',
        stronger:
          'I’m applying for the Support Analyst role at Example Shop. Today I [what you do that this job needs] at [where you work].',
        why: 'It names the job and the company, then says what you do now.',
      },
      {
        title: 'The proof',
        weak: 'I am a hard-working team player with great communication skills.',
        stronger:
          'At [where you worked], I [what you did], which helped [who] to [what got better]. [A real number, if you have one.]',
        why: 'One thing you did says more than a list of qualities.',
      },
      {
        title: 'A skill you don’t have yet',
        weak: 'Unfortunately, I have no experience with SQL.',
        stronger:
          'SQL is new to me. The closest I’ve done is [something similar], and I’m learning it by [how].',
        why: 'It’s honest, and it still gives them something to go on.',
      },
      {
        title: 'The closing',
        weak: 'I look forward to hearing from you at your earliest convenience.',
        stronger:
          'Thank you for reading. I’d be glad to talk about how I could help with [something the post says they need].',
        why: 'It thanks them, and ends on their job.',
      },
    ],
    /** #943: a paragraph to copy where a plain letter doesn't fit the person's story. */
    storiesEyebrow: 'First job, new field, time away',
    storiesTitle: 'If your story isn’t simple',
    storiesLine:
      'Copy the paragraph that fits, paste it into your letter and fill in the brackets.',
    /** After "Copy text", for screen readers: which one. */
    storyCopy: 'for “{story}”',
    stories: [
      {
        title: 'Your first job',
        line: 'School, volunteering and projects count. Say what you did there.',
        paragraph:
          'This would be my first job in [the field]. At [school, a project or volunteering], I [something you did that this job needs], and it taught me [what you learned]. I’d like to put that to work at [the company].',
      },
      {
        title: 'A career change',
        line: 'Lead with what carries over from the work you know.',
        paragraph:
          'I’m moving from [what you do now] to [the new field]. In my work I [something you did that this job needs too]. To prepare, I [a course, a project or practice]. This role at [the company] is the next step because [your reason].',
      },
      {
        title: 'Time away from work',
        line: 'A sentence or two is plenty. How much you say about why is up to you.',
        paragraph:
          'I was away from work from [month and year] to [month and year], [the reason, if you want to share it]. During that time I [something you kept up or learned, if you did]. I’m ready to return, and I’d like it to be as [the role] at [the company].',
      },
    ],
    moreEyebrow: 'After the letter',
    moreTitle: 'Your deputy can do more',
    moreLine:
      'One letter is a start. Sign up free and your deputy writes one for every job it finds, with a résumé to match.',
    more: [
      {
        title: 'A letter for every job',
        line: 'With AI on your own key, written for each role it finds. Still only what’s true.',
      },
      {
        title: 'A résumé to match',
        line: 'The same job gets a tailored résumé, with its ATS score.',
      },
      {
        title: 'Both sent together',
        line: 'The extension attaches the letter and résumé. You click Submit.',
      },
    ],
    moreScenes: {
      top: 'Top 3 roles',
      tailored: 'Tailored',
      submit: 'Submit',
      letter: 'Dear Acme team,',
      written: 'Written for you',
    },
    moreLink: 'See all features',
    faqTitle: 'Questions',
    faq: [
      [
        'Do I need a cover letter?',
        'If the form asks for one, send one. If it’s optional, a short letter lets you say why you want this job and explain what a résumé can’t, like a career change. If there’s nowhere to add one, you can skip it.',
      ],
      [
        'How long should it be?',
        'No more than a page. We suggest {min} to {max} words, and the check beside your letter counts them for you. For a quick email, the Short tone is fine. If the form sets a limit, follow that.',
      ],
      [
        'Does it use AI?',
        'No. Your deputy follows fixed rules on your device: it reads the job post and your résumé and fills our sentences with what it finds. Signed in, the app can also write a letter with AI on your own key.',
      ],
      [
        'Is my résumé uploaded or stored?',
        'No. The file is read in your browser and the letter is made there. Nothing is sent to us or kept after you close the page.',
      ],
      [
        'Will it make up experience?',
        'Never. It writes about a skill only when your résumé shows it, using your own line. A skill the job asks for that your résumé doesn’t show is left as a gap for you.',
      ],
      [
        'Which tone should I pick?',
        'Formal suits most companies. Warm reads friendlier for startups and smaller teams. Short is for forms with a tight limit.',
      ],
      [
        'How do I get a PDF?',
        'Click Download PDF, then choose “Save as PDF” in the print window. You get one page in the design you picked.',
      ],
      ['Is it free?', 'Yes. 3 letters without an account; sign up free to keep going.'],
    ],
  },
  /**
   * #376: the credits page (`/credits`), linked from the footer: the credits the job-title lists
   * and the place names require wherever classified jobs are shown or given out. Each `credit` is
   * the PUBLISHER'S OWN WORDING, copied from packages/catalog/data/titles/README.md and
   * data/places/README.md ("Licences and credits"): never shorten or reword it. `{slot}` becomes
   * the link of the same name in `links`. A test checks every credit against the READMEs.
   */
  creditsPage: {
    eyebrow: 'Credits',
    title: 'Data credits.',
    intro:
      'JobDeputy sorts jobs by their titles and places using open data, and one résumé template adapts an open-source design. Each credit is below, in its own words.',
    /** The page title in the browser tab. */
    tabTitle: 'Credits',
    sectionsLabel: 'Data sources',
    /** Under the title lists' credits: a link to the list of what JobDeputy changed in them. */
    titlesChanged: 'What we changed in the job-title lists',
    titlesChangedUrl:
      'https://github.com/jobdeputy/jobdeputy/blob/main/packages/catalog/data/titles/README.md#what-we-changed',
    /** Under the place names' credit: a link to what JobDeputy changed in them. */
    placesChanged: 'What we changed in the place names',
    placesChangedUrl:
      'https://github.com/jobdeputy/jobdeputy/blob/main/packages/catalog/data/places/README.md#what-we-changed',
    /** #602: the Proven résumé template is adapted from Jake's Resume (MIT): its notice, whole. */
    jakesResume: {
      title: 'Proven résumé template',
      credit:
        'The Proven résumé and cover letter template is adapted from {project} by Jake Gutierrez, used under the {licence} licence. JobDeputy has changed it.',
      links: {
        project: { label: 'Jake’s Resume', href: 'https://github.com/jakegut/resume' },
        licence: { label: 'MIT', href: 'https://opensource.org/license/mit' },
      },
      notice: 'Copyright (c) 2020 Jake Gutierrez',
      permission: [
        'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:',
        'The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.',
        'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.',
      ],
    },
    onet: {
      title: 'O*NET',
      credit:
        'This page includes information from the {database} by the U.S. Department of Labor, Employment and Training Administration (USDOL/ETA). Used under the {licence} license. O*NET® is a trademark of USDOL/ETA. JobDeputy has modified all or some of this information. USDOL/ETA has not approved, endorsed, or tested these modifications.',
      links: {
        database: {
          label: 'O*NET 31.0 Database',
          href: 'https://www.onetcenter.org/database.html',
        },
        licence: { label: 'CC BY 4.0', href: 'https://creativecommons.org/licenses/by/4.0/' },
      },
    },
    ukSoc: {
      title: 'UK SOC 2020 coding index',
      credit: 'Contains public sector information licensed under the Open Government Licence v3.0.',
      /** The source the ONS's credit must name beside it (the README's wording). */
      source: 'Office for National Statistics, SOC 2020 Volume 2, the coding index.',
      sourceLabel: 'Source:',
    },
    esco: {
      title: 'ESCO',
      credit:
        'This service uses the ESCO classification of the European Commission. JobDeputy uses a part of it (the English occupation labels and their ISCO-08 groups) in a modified form.',
    },
    geonames: {
      title: 'GeoNames',
      credit:
        'Place names from {geonames}, licensed under {licence}. JobDeputy has selected and changed them.',
      links: {
        geonames: { label: 'GeoNames', href: 'https://www.geonames.org/' },
        licence: { label: 'CC BY 4.0', href: 'https://creativecommons.org/licenses/by/4.0/' },
      },
    },
  },
  /**
   * #304: the privacy policy (`/privacy`). A LEGAL TEXT: drafted by the agent, approved by the
   * maintainer; change it only with the maintainer's approval, and move `date` when it changes.
   * Every statement must stay true of the code: docs/data-model.md, docs/security.md, and
   * decisions 0009, 0017, 0020, 0027.
   */
  /**
   * #408: the terms of service (`/terms`), in the privacy policy's shape. A first, standard draft:
   * a legal text the maintainer approves before launch; change it only with that approval. Blocks
   * may say {email} (the support address) and {privacy} (a link to the policy). The operator is
   * named only in the privacy policy's "Who are we?" (the maintainer's call, 2026-12-07).
   */
  termsPage: {
    eyebrow: 'Terms',
    title: 'Terms of service.',
    intro:
      'The rules for using JobDeputy: what we do, what you agree to, and what we can’t promise.',
    tabTitle: 'Terms of service',
    updated: 'Effective {date}',
    date: 'December 7, 2026',
    sectionsLabel: 'Terms of service sections',
    readMore: 'Read more',
    /** The {privacy} link in a block. */
    privacyLabel: 'privacy policy',
    lead: [
      'These terms are an agreement between you and JobDeputy (“we”, the JobDeputy team). They cover jobdeputy.com, our MCP server and our browser extension (together, the “Services”). By creating an account or using the Services, you agree to them. If you don’t agree, please don’t use the Services.',
      'Who runs JobDeputy, and how we handle your personal information, is explained in our {privacy}, which is part of these terms.',
    ],
    summaryTitle: 'In short',
    summary: [
      'JobDeputy is free. It finds jobs for you and helps you apply, but you decide: no application is sent until you click Submit.',
      'Check everything before you send it. Tailored résumés, cover letters and answers are drafts made with AI, and can be wrong.',
      'Be honest, use JobDeputy only for your own job search, and follow the rules of the sites you apply on.',
      'We can’t promise interviews, offers, or that the Services will always be available.',
      'You can delete your account at any time.',
    ],
    sections: [
      {
        id: 'who',
        title: 'Who can use JobDeputy?',
        summary:
          'Anyone 18 or older (or the age of majority where you live) who is looking for work for themselves.',
        details: [
          'You must be able to make a binding agreement where you live. If you use the Services for an organization, you confirm you may accept these terms for it.',
          'While JobDeputy is in a private beta, sign-up may be by invitation only.',
        ],
      },
      {
        id: 'account',
        title: 'Your account',
        summary:
          'Keep your sign-in safe, give true information, and tell us at {email} if you think someone else is using your account.',
        details: [
          'You are responsible for what happens under your account, including what an assistant you connect does with the permissions you gave it.',
          'One account per person. Don’t share your account or create one for someone else.',
        ],
      },
      {
        id: 'what',
        title: 'What JobDeputy does, and what you decide',
        summary:
          'We search the careers pages you point us to, rate how well each job fits you, and prepare tailored résumés, cover letters and answers. You review them and you click Submit.',
        details: [
          'JobDeputy never submits an application on its own. The browser extension can fill in a form, but you check it and send it yourself.',
          'Drafts made with AI can contain mistakes. You are responsible for what you send to an employer, so read it first.',
          'Fit scores and ATS match scores are estimates to help you choose. They don’t predict what an employer will decide.',
        ],
      },
      {
        id: 'content',
        title: 'Your content',
        summary:
          'What you give us (your profile, résumés and answers) stays yours. You let us use it only to run the Services for you.',
        details: [
          'You give JobDeputy permission to store, process and transform your content (for example, to tailor a résumé) only to provide the Services to you, as described in our {privacy}.',
          'You confirm you have the right to use what you upload, and that it is true. Don’t upload other people’s personal information without their permission.',
        ],
      },
      {
        id: 'keys',
        title: 'Your own AI key and connected assistants',
        summary:
          'If you add your own AI key, its provider’s terms and charges apply to you. We use it only for tasks you start.',
        details: [
          'You are responsible for any costs your AI provider charges for your key. You can remove the key at any time.',
          'An assistant you connect can do only what you allowed it to. You can disconnect it at any time.',
        ],
      },
      {
        id: 'use',
        title: 'Fair use',
        summary:
          'Use JobDeputy honestly and only for your own job search. Don’t misuse it or the sites it reads.',
        details: [
          {
            items: [
              'Don’t give false information to employers, or apply in someone else’s name.',
              'Don’t use the Services to send spam, mass applications you haven’t reviewed, or anything unlawful.',
              'Don’t try to break, overload, or get around the limits of the Services, or reach data that isn’t yours.',
              'Follow the terms of the job sites and careers pages you use.',
            ],
          },
          'We may limit or suspend an account that breaks these rules, and will tell you why where we can.',
        ],
      },
      {
        id: 'others',
        title: 'Other websites',
        summary:
          'Job listings and application forms belong to employers and job sites. We don’t control them and aren’t responsible for them.',
        details: [
          'A listing may be out of date, closed, or wrong. Employers make their own decisions about applications.',
        ],
      },
      {
        id: 'free',
        title: 'A free service, provided as it is',
        summary:
          'JobDeputy is free and open source. We work hard to keep it running well, but provide it “as is”, without guarantees.',
        details: [
          'We don’t promise that the Services will always be available, free of errors, or that you will get an interview or a job.',
          'We may change, pause or stop parts of the Services. If we stop them altogether, we’ll tell you first where we can, so you can download or delete your data.',
        ],
      },
      {
        id: 'liability',
        title: 'Limits on our responsibility',
        summary:
          'As far as the law allows, we aren’t responsible for indirect losses, such as a missed job opportunity.',
        details: [
          'Nothing in these terms limits responsibility that the law doesn’t allow us to limit, or your rights as a consumer where you live.',
        ],
      },
      {
        id: 'ending',
        title: 'Ending your account',
        summary:
          'You can delete your account at any time by writing to {email}. Your data is then deleted, as our {privacy} explains.',
        details: ['We may end an account that seriously or repeatedly breaks these terms.'],
      },
      {
        id: 'changes',
        title: 'Changes to these terms',
        summary:
          'If we change these terms, we’ll update the date above and, for important changes, tell you before they apply.',
        details: [
          'If you keep using the Services after a change applies, you accept the new terms. If you don’t accept them, you can delete your account.',
        ],
      },
      {
        id: 'contact',
        title: 'Questions?',
        summary: 'Write to us at {email}.',
        details: [],
      },
    ],
  },
  privacyPage: {
    eyebrow: 'Privacy',
    title: 'Privacy policy.',
    intro:
      'What JobDeputy keeps about you, why, where, for how long, who else sees it, and how to have it deleted.',
    tabTitle: 'Privacy',
    /** "Effective December 5, 2026". Blocks may say {email} (a link to the support address), {operator} and {maintainers} (a link to the contributors). */
    updated: 'Effective {date}',
    date: 'December 31, 2026',
    /**
     * Who runs JobDeputy, as the law names it. No postal address: email is the only contact (the
     * maintainer's call, 2026-12-05). Change it only with the maintainer's approval.
     */
    operator: 'run by its open-source maintainers, led by Navaneeth Kumar Buddi',
    sectionsLabel: 'Privacy policy sections',
    /** The fold under each section's short answer, as on Starlink's policy. */
    readMore: 'Read more',
    /** The {maintainers} link in a block. */
    maintainersUrl: 'https://github.com/jobdeputy/jobdeputy/graphs/contributors',
    maintainersLabel: 'on GitHub',
    /** The paragraphs before the summary: what the policy covers, and how to read it. */
    lead: [
      'This policy explains what personal information JobDeputy collects, how we use it, who we share it with, and the choices and rights you have. It covers jobdeputy.com, our MCP server (the connector that lets AI assistants such as Claude work with your JobDeputy data) and our browser extension (together, the “Services”).',
      'Where this policy says “including”, it means “including but not limited to”: a list of examples is not a complete list.',
    ],
    summaryTitle: 'In short',
    summary: [
      'JobDeputy is a free, personal, open-source project. It makes no money: no ads, nothing to buy, and no requests for donations.',
      'We keep what you give us so we can find jobs for you and help you apply.',
      'We never sell your data, use it for advertising, or use it to train AI models. We use no tracking cookies.',
      'Our AI model sees only what a task needs. An assistant you connect sees only what you allowed.',
      'We store your data in the United States, encrypted.',
      'You can ask us at any time to show, correct or delete your data, or your whole account.',
    ],
    /**
     * Each section: a question, a short answer that is always shown (`summary`), and the details
     * folded under "Read more" (`details`; none means nothing to fold).
     */
    sections: [
      {
        id: 'who',
        title: 'Who are we?',
        summary:
          'JobDeputy (“we”, the JobDeputy team) is {operator}, who decide how your data is used. Write to us at {email}.',
        details: [
          'JobDeputy is a personal, open-source project, built so anyone can use it. It makes no money: there is nothing to buy, no ads, and we don’t ask for funding or donations. If that changes, we will update this policy first.',
          'The project’s maintainers are listed {maintainers}.',
        ],
      },
      {
        id: 'collect',
        title: 'What personal information do we collect?',
        summary:
          'What you give us, and what JobDeputy makes for you from it: your account, profile and résumés, the jobs we find for you, and your applications.',
        details: [
          {
            items: [
              'Your account: your email address, and your password or the Google account you sign in with. From Google we take only your email address and an ID for your Google account.',
              'Your profile: your name, contact details, location, links, experience, skills and languages, and your answers to common application questions (such as work authorization, notice period and expected salary). We never ask for or keep your current salary, government ID numbers, or bank or card details.',
              'Your choices: where you are in your search, which version of our terms you agreed to and when, and whether you want job-search tips by email.',
              'Voluntary self-identification answers (such as gender, race, veteran and disability status), only if you give them. They are encrypted, used only to fill those same questions on applications, and never sent to an AI model or shown to an assistant.',
              'Your résumés, the tailored résumés and cover letters made from them, and answer drafts.',
              'The careers pages you ask us to search, the jobs found there, how well each fits you, and your applications and their stages.',
              'If you add your own AI key: the key, encrypted, and when you agreed to use it, to use it for the chat, and to use it for interview practice.',
              'The assistants you connect, what each may do, and when each was last used.',
              'A history of changes to your account, and counts of what you used (for example AI tokens per month). It holds no answers, résumé text or keys.',
              'Problem reports you send: what you write, the page, the app version, your browser, and recent error codes. Never your answers, résumés or email address.',
              'If you’re invited to join before sign-up opens to everyone: your email address, so you can sign up. We delete it when sign-up opens to everyone, or sooner if you ask.',
            ],
          },
          'You need an email address to have an account. Everything else is optional, but JobDeputy can do less for you without it.',
        ],
      },
      {
        id: 'sources',
        title: 'How do we collect it?',
        summary:
          'Mostly from you. Also from Google if you sign in with it, from the job sites you point us to, and from your browser when you visit.',
        details: [
          {
            items: [
              'From you: what you type, upload or choose in the Services, including through an assistant you connect.',
              'From Google, if you sign in with Google: your email address and an ID for your Google account.',
              'From the careers pages and job boards you point us to: the public job listings there. Nothing about you is sent to them.',
              'Automatically, when you use the Services: your IP address and browser, which our hosting sees on every visit. We use them only to deliver the Services and keep them secure, and they can appear in service logs.',
            ],
          },
          'We use no advertising or analytics tools and set no tracking cookies. The site keeps your sign-in in your browser’s storage so you stay signed in, and an open chat conversation or interview practice in the tab’s storage until you close the tab or sign out in it. We don’t track you across other sites, so we treat every visit the same whether or not your browser sends a Do Not Track signal.',
        ],
      },
      {
        id: 'use',
        title: 'How and why do we use it?',
        summary:
          'Only to run JobDeputy for you. We don’t sell your data, use it for advertising, or use it to train AI models.',
        details: [
          'We use it to find and rank jobs, tailor your résumé and cover letters, fill applications when you ask, track your applications, keep your account secure, and answer your problem reports.',
          'We process your data because you asked us to run JobDeputy for you (our contract with you); with your consent, for your own AI key; with your explicit consent, given when you save them, for your voluntary self-identification answers, which we send only to the employers whose forms you fill; in our legitimate interest in keeping the Services secure; and to meet our legal obligations, such as answering a lawful request. You can withdraw a consent at any time by removing the key or the answers in the app.',
          'We score how well each job fits you automatically. That only orders your list of jobs: it makes no decision with legal or similarly significant effects on you.',
          'Searches fetch the public careers pages and job-board listings you point us to, as an openly named crawler that follows each site’s rules. They send nothing about you to those sites.',
        ],
      },
      {
        id: 'ai',
        title: 'Which AI models see it?',
        summary:
          'Our own AI model runs on Amazon Web Services in the United States. If you add your own OpenAI or Anthropic key, a task’s text goes to that provider instead, and so do your chat messages and interview practice.',
        details: [
          'By default, JobDeputy’s AI model runs on Amazon Web Services (Amazon Bedrock), in the same United States Region as your data. Amazon processes this text for us and does not use it to train AI models.',
          'If you add your own key from OpenAI or Anthropic, the text a task needs (for example a job posting, your profile, your résumé and what you write about your jobs) goes to that provider, under its terms and privacy policy, for the tasks you start. The chat works only with your own key: each message you send, the recent messages of that conversation, and what the chat looks up to answer it (your profile, jobs, résumés and applications) go to that provider. JobDeputy passes your messages on and doesn’t keep them: a conversation stays in your browser tab and is gone when you close the tab or sign out in it. We keep only counts: the messages you sent, and the AI tokens they used.',
          'Interview practice, too, works only with your own key: the job’s posting, your résumé (not the name and contact details at its top), the skills you confirmed, the questions and your answers go to that provider. JobDeputy passes your answers on and doesn’t keep them, the questions or the feedback: they stay in your browser tab and are gone when you close the tab or sign out in it. We keep only counts: the practice steps you used, and the AI tokens they used.',
          'We ask for your agreement before a key is first used, before the chat first uses it, and before interview practice first uses it. You can remove a key at any time.',
        ],
      },
      {
        id: 'assistants',
        title: 'What do the assistants you connect see?',
        summary:
          'An assistant you connect, such as Claude, can read and change only what you allowed, and only while it stays connected. It applies for you on its own only if you turn on auto-apply.',
        details: [
          'What you allow is chosen when you connect it, and listed in Help. What the assistant reads goes to its provider, under the provider’s terms and privacy policy.',
          'An assistant never sees your AI keys or AI settings, your activity history or your voluntary self-identification answers. JobDeputy doesn’t receive your conversations with an assistant you connect, only the requests it sends to JobDeputy, which may include text from your conversation that the assistant chose to send. (The chat inside JobDeputy is different: see “Which AI models see it?”.)',
          'If you turn on auto-apply for one assistant, it may submit applications for you without asking each time, within the limits you set in the app. JobDeputy itself never submits: it records what the assistant reports it sent. Auto-apply pauses if anything looks wrong, and you can turn it off at any time.',
          'You can change what an assistant may do, or disconnect it, at any time: open Settings, then AI assistants. One unused for 90 days is disconnected.',
        ],
      },
      {
        id: 'extension',
        title: 'What does the browser extension do?',
        summary:
          'It fills application forms on the job sites it supports, when you ask. It reads no other pages, tabs or browsing history.',
        details: [
          'If you install it, the extension reads an application form’s questions, and the page’s address to know which job it is, on the job sites it supports, and fills them from your JobDeputy data when you ask. It saves something to your account only when you choose to. Its sign-in is kept in storage the browser clears when it closes.',
          'When you ask it for answer drafts, it sends the form’s questions and the job posting to JobDeputy, where an AI model (ours, or your own key’s provider) drafts the answers. They are kept with your drafts for 30 days.',
        ],
      },
      {
        id: 'sharing',
        title: 'Who do we share it with?',
        summary:
          'Only with the services that run JobDeputy, the employers you apply to, and the AI providers and assistants you choose, or when the law requires it. We never sell it.',
        details: [
          {
            items: [
              'Employers: what you choose to send when you apply. That is under the employer’s own terms and privacy notice.',
              'Amazon Web Services, which hosts JobDeputy, stores your data, runs our AI model and sends our account emails.',
              'Google, if you sign in with Google. Google also hosts the inbox where mail to {email} arrives, so it holds what you write to us.',
              'OpenAI or Anthropic, only if you add your own key with them (see “Which AI models see it?”).',
              'Assistants you connect (see “What do the assistants you connect see?”).',
              'The law: if we are legally required to, and only as much as required.',
            ],
          },
          'We share it with no one else, apart from the companies these services use to run themselves. The people who run JobDeputy see your data only to fix a problem you reported, or to keep the Services secure. A problem report’s first lines are emailed to them so they can answer it.',
        ],
      },
      {
        id: 'where',
        title: 'Where do we store it?',
        summary: 'In the United States, encrypted, whatever country you use JobDeputy from.',
        details: [
          'We store your data in Amazon Web Services’ us-east-1 Region. If you use the Services from outside the United States, your data is transferred to the United States, where data protection laws may differ from those in your country. We have no transfer agreement to rely on: we transfer it because you ask us to provide the Services from the United States, and we protect it there as this policy describes.',
          'What you send to employers, to your own AI key’s provider or to an assistant is handled where they are, under their own terms.',
        ],
      },
      {
        id: 'security',
        title: 'How do we protect it?',
        summary: 'We encrypt your data, scan every upload for malware, and limit who can reach it.',
        details: [
          'Your data is encrypted when stored and when it travels. Your AI keys and voluntary self-identification answers are encrypted again, with a key only the parts of JobDeputy that need them can use.',
          'Only the people who run JobDeputy can reach your data, and only for the reasons under “Who do we share it with?”. No system is perfectly secure, but if a breach affects your data, we will tell you as the law requires.',
        ],
      },
      {
        id: 'keep',
        title: 'How long do we keep it?',
        summary:
          'Your account data until you delete your account. Most other records for 7 days to 1 year, and service logs for 14 days.',
        details: [
          {
            items: [
              'Your account, profile, résumés, applications and connected assistants: until you delete your account.',
              'Tailored versions: the latest 10 per company and 3 cover letters per job, plus any you applied with. Drafts from an assistant: the latest 5 per company and 3 per job.',
              'Jobs you never acted on: 7 days after they close or you hide them.',
              'Pages fetched by a search, answer drafts and application packets: 30 days.',
              'Search runs, problem reports and auto-apply records: 180 days.',
              'Your activity history and per-company application history: 1 year.',
              'Usage counts: until you delete your account.',
              'Service logs: 14 days. They identify your account by a number, never by your email, answers or résumé text.',
            ],
          },
        ],
      },
      {
        id: 'delete',
        title: 'How do you delete your account?',
        summary:
          'Write to us from your account’s email address. We delete your account and everything in it within 30 days of confirming the request is yours.',
        details: [
          'Deleting it signs you out everywhere, disconnects every assistant, and erases your profile, résumés, applications, keys and every other record and file, with a final check within 15 minutes.',
          'Copies in our encrypted backups are gone within 35 days, and service logs within 14 days.',
        ],
      },
      {
        id: 'rights',
        title: 'What are your privacy rights?',
        summary:
          'Wherever you live, you can ask us to show, correct or delete your data, or to stop using it. Write to {email}.',
        details: [
          'Depending on where you live, the law may give you rights over your personal data. We give the same rights to everyone, in every country. You can ask us to:',
          {
            items: [
              'show you the data we keep about you, or give you a copy in a common machine-readable format (JSON);',
              'correct it (you can correct most of it yourself in the app);',
              'delete it, or your whole account;',
              'limit how we use it while a question about it is settled, or object to a use based on our legitimate interest;',
              'stop using it for a purpose, or withdraw a consent you gave.',
            ],
          },
          'To protect your account, we may ask you to confirm a request comes from you, usually by writing from your account’s email address. We answer within 30 days, sooner where the law requires, and never treat you differently for asking.',
          'Where the law allows, you can name someone to use these rights for you if you die or can’t act yourself.',
          'If you’re unhappy with our answer, you can also complain to the data protection authority where you live.',
        ],
      },
      {
        id: 'children',
        title: 'Can children use JobDeputy?',
        summary:
          'No. JobDeputy is for adults looking for work, and isn’t meant for anyone under 18. If you think someone under 18 has given us data, write to us and we will delete it.',
        details: [],
      },
      {
        id: 'third-parties',
        title: 'What about other websites and services?',
        summary:
          'Sites and services we don’t run have their own terms and privacy policies, which apply to what you share with them.',
        details: [
          'That includes employers’ careers pages and application forms, job boards, Google, the AI providers whose keys you add, and the assistants you connect.',
        ],
      },
      {
        id: 'changes',
        title: 'Will this policy change?',
        summary:
          'If it does, we update the date at the top, and we email you before an important change takes effect. We won’t use data you already gave us in a new way without asking you first.',
        details: [],
      },
      {
        id: 'contact',
        title: 'How can you contact us?',
        summary:
          'Write to us at {email}. Email is the only way to reach us: we have no office or postal address.',
        details: [],
      },
    ],
  },
  /** #1204: the side menu, beside its places. */
  sideMenu: {
    deputy: 'Ask deputy',
    help: 'Help',
    finding: 'Finding jobs…',
    /** With how many jobs came today. */
    findingFresh: 'Finding jobs… · {count} new',
    fresh: { one: '1 new today', other: '{count} new today' },
    ready: 'Ready',
    /** What the deputy says on his card, by what he is doing. */
    says: {
      finding: 'Checking for jobs now.',
      found: 'Here’s what I found.',
      ready: 'Ready when you are.',
    },
    /** Read after "Applications" and its number. */
    due: 'to follow up on',
  },
  /** Signing out (in Settings; in the header where there is no menu). */
  /** #1204: the signed-in app's header (app-header.tsx): search, the chat, the account menu. */
  appHeader: {
    /** The search of the app itself; new jobs are searched for in Find jobs. */
    search: {
      label: 'Search jobs',
      placeholder: 'Search jobs, a company or a link',
      open: 'Search jobs',
      close: 'Close search',
      results: 'Search results',
      groups: {
        pages: 'Pages and settings',
        jobs: 'Your jobs',
        applications: 'Your applications',
        find: 'New jobs',
      },
      /** The last result, always there: Find jobs, with the words typed. */
      find: 'Find new jobs for “{words}”',
      findLink: 'Look for jobs at this link',
      loading: 'Looking in your jobs and applications…',
      failed: 'Your jobs and applications didn’t load, so they aren’t in these results.',
      /** Read out as the results change. */
      count: { one: '{count} result', other: '{count} results' },
      /** Other words people type for each page, beside its name. Never shown. */
      also: {
        dashboard: 'home start briefing follow up',
        matches: 'matches saved jobs list',
        search: 'search new link company crawl',
        applications: 'applied status interview offer history tracker',
        profile: 'you name contact skills about',
        roles: 'job titles preferences pay salary location remote sponsorship visa',
        resumes: 'cv upload tailored documents',
        settings: 'account sign out log out',
        assistants: 'claude chatgpt connect mcp auto apply',
        aiKey: 'api key openai anthropic gemini model credits',
        help: 'support contact questions privacy',
        deleteAccount: 'remove close account data',
      },
      preferences: 'Target roles and preferences',
      deleteAccount: 'Delete account',
      feedback: 'report a problem bug contact',
    },
    /** The bell: what needs the person now, each row opening the place to do it. */
    notifications: {
      label: 'Notifications',
      waiting: '{count} new',
      review: {
        one: '1 résumé is ready for you to review',
        other: '{count} résumés are ready for you to review',
      },
      due: {
        one: '1 application to follow up on today',
        other: '{count} applications to follow up on today',
      },
      finding: 'Finding jobs for you now…',
      none: 'You’re all caught up.',
      loading: 'Checking what needs you…',
      failed: 'Some notifications didn’t load.',
    },
    account: {
      /** Read after the person's name, which with it names the button. */
      menu: 'account menu',
      free: 'Free access',
      premium: 'Premium',
      ai: {
        own: 'Using your {provider} key ending {last4}',
        free: 'Using JobDeputy’s free AI runs',
        none: 'No AI chosen yet',
      },
      profile: 'Profile',
      settings: 'Settings',
      /** The prototype's row for the AI the deputy uses; the line under it says which. */
      aiRow: 'Your own AI key',
      help: 'Help',
      report: 'Report a problem',
      toNight: 'Night mode',
      toDay: 'Day mode',
      signOut: 'Sign out',
    },
  },
  signedIn: {
    signOut: 'Sign out',
    signingOut: 'Signing out…',
    /** #153: the header's mark for the premium tier. */
    premium: 'Premium',
  },
} as const;

/**
 * Same keys as `en`, any text: the shape every future language file must match. Lists keep their
 * length (two wordmark parts, two title lines, three steps), because the UI is built around them.
 */
type Widen<T> = T extends string ? string : { readonly [K in keyof T]: Widen<T[K]> };
export type Copy = Widen<typeof en>;
