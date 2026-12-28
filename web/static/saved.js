// Views saved in this browser, latest first: `{ id, name, link, picture }`, with a small picture as
// a data URL

const KEY = 'places';

const $ = (id) => document.getElementById(id);

function load() {
    try {
        const places = JSON.parse(localStorage.getItem(KEY));
        const isValid = (place) => ['id', 'name', 'link', 'picture'].every((field) => typeof place?.[field] === 'string')
            && place.picture.startsWith('data:image/');
        return Array.isArray(places) ? places.filter(isValid) : [];
    } catch {
        return [];
    }
}

function row(place, open, change) {
    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'place';
    go.setAttribute('aria-label', `Go to ${place.name}`);
    const picture = document.createElement('img');
    picture.src = place.picture;
    picture.alt = '';
    go.append(picture);
    go.addEventListener('click', () => open(place.link));

    const name = document.createElement('input');
    name.value = place.name;
    name.maxLength = 80;
    name.setAttribute('aria-label', 'Name of the place');
    name.addEventListener('change', () => {
        const renamed = name.value.trim() || place.name;
        change((places) => places.map((other) => (other.id === place.id ? { ...other, name: renamed } : other)));
    });
    name.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') name.blur();
    });

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '×';
    remove.setAttribute('aria-label', `Remove ${place.name}`);
    remove.addEventListener('click', () => change((places) => places.filter((other) => other.id !== place.id)));

    const item = document.createElement('li');
    item.append(go, name, remove);
    return item;
}

/**
 * Connects the list of saved places in the menu to `current()`, the `{ name, link, picture }` of
 * the view, and `open(link)`.
 */
export function setupSavedPlaces(current, open) {
    const show = () => {
        const places = load();
        $('saved-places').replaceChildren(...places.map((place) => row(place, open, change)));
        $('saved-places').hidden = places.length === 0;
    };
    // Starts from what is stored, which another tab may have changed
    const change = (edit) => {
        let isStored = true;
        try {
            localStorage.setItem(KEY, JSON.stringify(edit(load())));
        } catch {
            isStored = false;
        }
        $('places-full').hidden = isStored;
        show();
    };

    $('save-place').addEventListener('click', () => {
        const place = { id: `${Date.now()}-${Math.random()}`, ...current() };
        change((places) => [place, ...places]);
    });
    addEventListener('storage', ({ key }) => {
        if (key === KEY || key === null) show();
    });
    show();
}
