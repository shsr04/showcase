/** Connects the drawer rules to the page: buttons, open diskettes, flight and keys. */
import { clearOf, createSwitcher, groupDisks, numeral, pickMode, readDrawer, saveDrawer, spread } from "./logic.js";

const GAP = 10;
const FLY_IN = { duration: 200, step: 8, easing: "cubic-bezier(0.5, 0, 0.9, 0.5)" };
const FLY_OUT = { duration: 230, step: 10, easing: "cubic-bezier(0.15, 0.85, 0.3, 1.12)" };
const SLIDE_SHUT = 200;
const SLIDE_OPEN = 240;

function createTabs(list, count) {
    return Array.from({ length: count }, (_, i) => {
        const tab = document.createElement("button");
        const text = numeral(i + 1);
        tab.type = "button";
        tab.id = `drawer-${i + 1}`;
        tab.className = "drawer-front";
        tab.setAttribute("role", "tab");
        tab.setAttribute("aria-label", `Drawer ${text}`);
        tab.innerHTML = `<span class="drawer-numeral">${text}</span><span class="drawer-handle"></span>`;
        list.append(tab);
        return tab;
    });
}

/** Sorts the diskettes into drawers and returns the controls for them. */
export function installDrawers({ desk, grid, reader, disks, reducedMotion, isLocked, onSwitch, playSound }) {
    const groups = groupDisks(disks);
    const tabs = createTabs(desk.querySelector('[role="tablist"]'), groups.length);
    const first = readDrawer({ getItem: (key) => window.localStorage.getItem(key) }, groups.length);
    let scene = null;
    let flights = [];
    let rushed = false;

    /** Gives every diskette of a drawer its place on the page. */
    function arrange(index) {
        const group = groups[index];
        const area = { width: grid.clientWidth, height: grid.clientHeight };
        const gridBox = grid.getBoundingClientRect();
        const readerBox = reader.getBoundingClientRect();
        const obstacle = {
            left: readerBox.left - gridBox.left - GAP,
            top: readerBox.top - gridBox.top - GAP,
            width: readerBox.width + GAP * 2,
            height: readerBox.height + GAP * 2,
        };
        const mode = pickMode({
            windowWidth: window.innerWidth,
            above: obstacle.top,
            beside: obstacle.left,
            disk: {
                width: Math.max(...group.map((disk) => disk.offsetWidth)),
                height: Math.max(...group.map((disk) => disk.offsetHeight)),
            },
        });

        spread(group.map((disk) => disk.dataset.code), mode).forEach(({ x, y, tilt }, i) => {
            const disk = group[i];
            const angle = Math.abs(tilt) * Math.PI / 180;
            const width = disk.offsetWidth * Math.cos(angle) + disk.offsetHeight * Math.sin(angle);
            const height = disk.offsetHeight * Math.cos(angle) + disk.offsetWidth * Math.sin(angle);
            const box = clearOf({
                left: x * Math.max(0, area.width - width),
                top: y * Math.max(0, area.height - height),
                width,
                height,
            }, obstacle, area);
            disk.style.left = `${box.left + (width - disk.offsetWidth) / 2}px`;
            disk.style.top = `${box.top + (height - disk.offsetHeight) / 2}px`;
            disk.style.setProperty("--tilt", `${tilt.toFixed(2)}deg`);
            disk.style.zIndex = String(mode !== "narrow" && y < 0.4 ? 10 + i : 2 + i);
        });
    }

    /** Puts each button over its modelled front, or back into the plain row. */
    function placeTabs() {
        tabs.forEach((tab, i) => {
            const box = scene?.frontRect(i);
            for (const side of ["left", "top", "width", "height"]) {
                tab.style[side] = box ? `${box[side]}px` : "";
            }
        });
    }

    /** Centre of the drawer opening, in page coordinates. */
    function mouth(index) {
        const box = scene ? scene.mouthRect(index) : tabs[index].getBoundingClientRect();
        const origin = scene ? scene.canvas.getBoundingClientRect() : { left: 0, top: 0 };
        return { x: origin.left + box.left + box.width / 2, y: origin.top + box.top + box.height / 2 };
    }

    async function fly(index, outwards) {
        if (reducedMotion) return;
        const { duration, step, easing } = outwards ? FLY_OUT : FLY_IN;
        const target = mouth(index);
        const gridBox = grid.getBoundingClientRect();

        flights = groups[index].map((disk, i) => {
            const dx = target.x - gridBox.left - disk.offsetLeft - disk.offsetWidth / 2;
            const dy = target.y - gridBox.top - disk.offsetTop - disk.offsetHeight / 2;
            const inside = { translate: `${dx}px ${dy}px`, scale: "0.16", rotate: `${i % 2 ? 70 : -70}deg`, opacity: 0 };
            const outside = { translate: "0px 0px", scale: "1", rotate: "0deg", opacity: 1 };
            const flight = disk.animate(outwards ? [inside, outside] : [outside, inside], {
                duration, easing, delay: i * step, fill: "both",
            });
            if (rushed) flight.finish();
            return flight;
        });
        const running = flights;
        await Promise.all(running.map((flight) => flight.finished.catch(() => {})));
        return () => running.forEach((flight) => flight.cancel());
    }

    async function slide(index, open) {
        if (!scene) return;
        const time = reducedMotion ? 0 : open ? SLIDE_OPEN : SLIDE_SHUT;
        const done = scene.slide(index, open, time);
        if (rushed) scene.finish();
        await done;
        placeTabs();
    }

    function show(index, visible) {
        groups[index].forEach((disk) => {
            disk.hidden = !visible;
        });
    }

    async function close(index) {
        rushed = false;
        const settle = await fly(index, false);
        show(index, false);
        settle?.();
        scene?.showContents(index, true);
        playSound("slide");
        await slide(index, false);
    }

    async function open(index) {
        rushed = false;
        playSound("latch");
        await slide(index, true);
        show(index, true);
        arrange(index);
        scene?.showContents(index, false);
        const settle = await fly(index, true);
        settle?.();
    }

    function mark(index) {
        tabs.forEach((tab, i) => {
            tab.setAttribute("aria-selected", String(i === index));
            tab.tabIndex = i === index ? 0 : -1;
        });
        grid.setAttribute("aria-labelledby", tabs[index].id);
    }

    const switcher = createSwitcher({
        initial: first,
        close,
        open,
        hurry() {
            rushed = true;
            flights.forEach((flight) => flight.finish());
            scene?.finish();
        },
    });

    function select(index) {
        if (isLocked() || !groups[index] || tabs[index].getAttribute("aria-selected") === "true") return;
        if (grid.contains(document.activeElement)) tabs[index].focus();
        onSwitch();
        mark(index);
        saveDrawer({ setItem: (key, value) => window.localStorage.setItem(key, value) }, index);
        desk.classList.add("is-busy");
        grid.classList.add("is-flying");
        switcher.request(index).finally(() => {
            if (switcher.busy) return;
            desk.classList.remove("is-busy");
            grid.classList.remove("is-flying");
        });
    }

    tabs.forEach((tab, i) => {
        tab.addEventListener("click", () => select(i));
        tab.addEventListener("pointerenter", () => scene?.setHover(i));
        tab.addEventListener("pointerleave", () => scene?.setHover(null));
        tab.addEventListener("focus", () => scene?.setHover(i));
        tab.addEventListener("blur", () => scene?.setHover(null));
        tab.addEventListener("keydown", (event) => {
            const last = tabs.length - 1;
            const next = { ArrowRight: i === last ? 0 : i + 1, ArrowLeft: i === 0 ? last : i - 1, Home: 0, End: last }[event.key];
            if (next === undefined) return;
            event.preventDefault();
            tabs[next].focus();
        });
    });

    window.addEventListener("keydown", (event) => {
        if (event.ctrlKey || event.altKey || event.metaKey || event.repeat) return;
        if (/^[1-9]$/.test(event.key)) select(Number(event.key) - 1);
    });

    // Note: Covers window resizes as well as late fonts that change the header height.
    new ResizeObserver(() => arrange(switcher.current)).observe(grid);
    new ResizeObserver(() => {
        scene?.resize();
        placeTabs();
    }).observe(desk);

    groups.forEach((_, i) => show(i, i === first));
    mark(first);
    arrange(first);
    desk.classList.add("is-ready");
    grid.classList.add("is-ready");

    return {
        select,
        counts: groups.map((group) => group.length),
        get current() {
            return switcher.current;
        },
        /** Swaps the plain buttons for a modelled desk, or back with `null`. */
        setScene(next) {
            scene = next;
            desk.classList.toggle("is-modelled", Boolean(next));
            next?.resize();
            groups.forEach((_, i) => {
                next?.showContents(i, i !== switcher.current);
                next?.slide(i, i === switcher.current, 0);
            });
            placeTabs();
        },
    };
}
