const API_BASE = "https://liquipedia.net/leagueoflegends/api.php";
const PORTAL_PAGE = "Portal:Teams/Americas";

const state = {
    teams: [],
    filtered: [],
    coachesLoaded: 0,
    coachesTotal: 0,
    loadCounter: 0
};

const elements = {
    loadButton: document.getElementById("load-data"),
    searchInput: document.getElementById("search"),
    leagueSelect: document.getElementById("league-filter"),
    status: document.getElementById("status"),
    tableBody: document.getElementById("teams-body")
};

const normalizeText = (value) =>
    value
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "");

const escapeHtml = (value) =>
    String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");

const escapeSelector = (value) => {
    if (window.CSS && CSS.escape) {
        return CSS.escape(value);
    }
    return value.replace(/["\\]/g, "\\$&");
};

const renderTagList = (items, emptyLabel) => {
    if (!items || items.length === 0) {
        return `<div class="tag-list"><span class="tag muted">${escapeHtml(emptyLabel)}</span></div>`;
    }

    return `
        <div class="tag-list">
            ${items.map((item) => `<span class="tag">${escapeHtml(item)}</span>`).join("")}
        </div>
    `;
};

const renderLoading = () =>
    `<div class="tag-list"><span class="tag muted">Carregando...</span></div>`;

const setStatus = (message) => {
    elements.status.textContent = message;
};

const updateStatus = () => {
    if (!state.teams.length) {
        setStatus("Aguardando carregamento.");
        return;
    }
    const total = state.teams.length;
    const visible = state.filtered.length;
    const coachesInfo = state.coachesTotal
        ? `${state.coachesLoaded}/${state.coachesTotal}`
        : "0/0";
    setStatus(`Times: ${total} | Exibidos: ${visible} | Treinadores: ${coachesInfo}`);
};

const renderTable = (teams) => {
    if (!teams.length) {
        elements.tableBody.innerHTML = `
            <tr class="empty-row">
                <td colspan="4">Nenhum time encontrado com os filtros atuais.</td>
            </tr>
        `;
        return;
    }

    elements.tableBody.innerHTML = teams
        .map((team) => {
            const playersHtml = renderTagList(team.players, "Sem jogadores");
            let coachesHtml = renderLoading();

            if (team.coachError) {
                coachesHtml = renderTagList([], "Indisponível");
            } else if (team.coaches !== null && team.coaches !== undefined) {
                coachesHtml = renderTagList(team.coaches, "Sem informação");
            }

            return `
                <tr data-team-id="${escapeHtml(team.id)}">
                    <td class="league-cell">${escapeHtml(team.league)}</td>
                    <td class="team-cell">
                        <a href="${escapeHtml(team.link)}" target="_blank" rel="noreferrer">
                            ${escapeHtml(team.name)}
                        </a>
                    </td>
                    <td>${playersHtml}</td>
                    <td class="coaches-cell">${coachesHtml}</td>
                </tr>
            `;
        })
        .join("");
};

const populateLeagueOptions = (teams) => {
    const leagues = Array.from(new Set(teams.map((team) => team.league))).sort((a, b) =>
        a.localeCompare(b)
    );

    elements.leagueSelect.innerHTML = "";
    elements.leagueSelect.appendChild(new Option("Todas as ligas", "all"));

    leagues.forEach((league) => {
        elements.leagueSelect.appendChild(new Option(league, league));
    });
};

const applyFilters = () => {
    const searchTerm = normalizeText(elements.searchInput.value.trim());
    const leagueFilter = elements.leagueSelect.value;

    state.filtered = state.teams.filter((team) => {
        if (leagueFilter !== "all" && team.league !== leagueFilter) {
            return false;
        }
        if (!searchTerm) {
            return true;
        }

        const haystack = normalizeText(
            [
                team.name,
                team.league,
                team.players.join(" "),
                (team.coaches || []).join(" ")
            ].join(" ")
        );

        return haystack.includes(searchTerm);
    });

    renderTable(state.filtered);
    updateStatus();
};

const fetchPageHtml = async (pageTitle) => {
    const params = new URLSearchParams({
        action: "parse",
        page: pageTitle,
        prop: "text",
        format: "json",
        origin: "*"
    });
    const response = await fetch(`${API_BASE}?${params.toString()}`);

    if (!response.ok) {
        throw new Error("Falha ao acessar a Liquipedia.");
    }

    const data = await response.json();
    const html = data?.parse?.text?.["*"];

    if (!html) {
        throw new Error("Conteúdo não encontrado.");
    }

    return html;
};

const getHeadingText = (heading) => {
    const headline = heading.querySelector(".mw-headline");
    return (headline ? headline.textContent : heading.textContent).trim();
};

const parseTeamTable = (table) => {
    if (!table) {
        return null;
    }

    const teamLink = table.querySelector(".team-template-text a");
    if (!teamLink) {
        return null;
    }

    const name = teamLink.textContent.trim();
    const href = teamLink.getAttribute("href");
    if (!href) {
        return null;
    }

    const id = decodeURIComponent(href.split("/").pop() || name).trim();
    const link = `https://liquipedia.net${href}`;

    const players = [];
    const rows = table.querySelectorAll("tr");

    rows.forEach((row) => {
        const firstCell = row.querySelector("td:first-child");
        if (!firstCell) {
            return;
        }

        const anchors = Array.from(firstCell.querySelectorAll("a[title]"));
        const playerAnchor = anchors.find((anchor) => {
            const hrefValue = anchor.getAttribute("href") || "";
            return !hrefValue.includes("Category:");
        });

        if (playerAnchor) {
            const playerName = playerAnchor.textContent.trim();
            if (playerName && !players.includes(playerName)) {
                players.push(playerName);
            }
        }
    });

    return {
        id,
        name,
        link,
        players,
        coaches: null,
        coachError: false,
        league: "Outros"
    };
};

const parsePortalTeams = (html) => {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const content = doc.querySelector(".mw-parser-output");
    if (!content) {
        return [];
    }

    let currentSection = "Outros";
    let currentSubsection = "";
    const teams = [];

    Array.from(content.children).forEach((node) => {
        if (node.tagName === "H2") {
            currentSection = getHeadingText(node) || currentSection;
            currentSubsection = "";
            return;
        }

        if (node.tagName === "H3") {
            currentSubsection = getHeadingText(node) || currentSubsection;
            return;
        }

        if (node.classList.contains("template-box")) {
            const table = node.querySelector("table.wikitable");
            const team = parseTeamTable(table);
            if (team) {
                team.league = currentSubsection || currentSection || "Outros";
                teams.push(team);
            }
        }
    });

    const uniqueTeams = [];
    const seen = new Set();
    teams.forEach((team) => {
        if (!seen.has(team.id)) {
            seen.add(team.id);
            uniqueTeams.push(team);
        }
    });

    return uniqueTeams;
};

const fetchTeamCoaches = async (teamId) => {
    const html = await fetchPageHtml(teamId);
    const doc = new DOMParser().parseFromString(html, "text/html");
    const labels = Array.from(
        doc.querySelectorAll(".infobox-cell-2.infobox-description")
    );

    const coachLabel = labels.find((label) =>
        label.textContent.trim().toLowerCase().includes("coach")
    );

    if (!coachLabel) {
        return [];
    }

    const valueCell = coachLabel.nextElementSibling;
    if (!valueCell) {
        return [];
    }

    const anchors = Array.from(valueCell.querySelectorAll("a[title]"));
    const coaches = anchors
        .filter((anchor) => {
            const hrefValue = anchor.getAttribute("href") || "";
            return !hrefValue.includes("Category:");
        })
        .map((anchor) => anchor.textContent.trim())
        .filter(Boolean);

    if (coaches.length) {
        return Array.from(new Set(coaches));
    }

    const text = valueCell.textContent.replace(/\s+/g, " ").trim();
    if (!text) {
        return [];
    }

    return text
        .split(/,|·|•|\\/g)
        .map((item) => item.trim())
        .filter(Boolean);
};

const updateCoachCell = (team) => {
    const row = document.querySelector(
        `tr[data-team-id="${escapeSelector(team.id)}"]`
    );
    if (!row) {
        return;
    }

    const cell = row.querySelector(".coaches-cell");
    if (!cell) {
        return;
    }

    if (team.coachError) {
        cell.innerHTML = renderTagList([], "Indisponível");
        return;
    }

    if (team.coaches === null || team.coaches === undefined) {
        cell.innerHTML = renderLoading();
        return;
    }

    cell.innerHTML = renderTagList(team.coaches, "Sem informação");
};

const loadCoaches = async (teams, loadId) => {
    const concurrency = 4;
    let index = 0;

    const runWorker = async () => {
        while (index < teams.length) {
            if (loadId !== state.loadCounter) {
                return;
            }
            const current = teams[index];
            index += 1;

            try {
                current.coaches = await fetchTeamCoaches(current.id);
            } catch (error) {
                current.coachError = true;
                current.coaches = [];
            }

            state.coachesLoaded += 1;
            updateCoachCell(current);
            updateStatus();
        }
    };

    await Promise.all(Array.from({ length: concurrency }, () => runWorker()));
};

const loadData = async () => {
    state.loadCounter += 1;
    const loadId = state.loadCounter;

    elements.loadButton.disabled = true;
    elements.searchInput.disabled = true;
    elements.leagueSelect.disabled = true;
    elements.tableBody.innerHTML = `
        <tr class="empty-row">
            <td colspan="4">Carregando times e jogadores...</td>
        </tr>
    `;
    setStatus("Carregando dados da Liquipedia...");

    try {
        const portalHtml = await fetchPageHtml(PORTAL_PAGE);
        if (loadId !== state.loadCounter) {
            return;
        }

        state.teams = parsePortalTeams(portalHtml);
        state.filtered = [];
        state.coachesLoaded = 0;
        state.coachesTotal = state.teams.length;

        populateLeagueOptions(state.teams);
        elements.searchInput.disabled = false;
        elements.leagueSelect.disabled = false;

        applyFilters();
        updateStatus();

        await loadCoaches(state.teams, loadId);
        if (loadId !== state.loadCounter) {
            return;
        }

        elements.loadButton.textContent = "Recarregar dados";
    } catch (error) {
        console.error(error);
        elements.tableBody.innerHTML = `
            <tr class="empty-row">
                <td colspan="4">Não foi possível carregar os dados. Tente novamente.</td>
            </tr>
        `;
        setStatus("Falha ao carregar dados da Liquipedia.");
    } finally {
        if (loadId === state.loadCounter) {
            elements.loadButton.disabled = false;
        }
    }
};

elements.loadButton.addEventListener("click", loadData);
elements.searchInput.addEventListener("input", applyFilters);
elements.leagueSelect.addEventListener("change", applyFilters);

updateStatus();
