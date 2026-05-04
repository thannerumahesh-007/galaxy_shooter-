// ==========================================
// GALAXY SHOOTER - CORE ENGINE
// Pure HTML5 Canvas & Vanilla JS
// ==========================================

const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');

canvas.width = window.innerWidth;
canvas.height = window.innerHeight;

// Handle window resizing
window.addEventListener('resize', () => {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
});

// --- STATE MANAGEMENT ---
let gameState = 'start'; // 'start', 'playing', 'gameover', 'warping'
let score = 0;
let sessionCrystals = 0;
let shakeAmount = 0;
let frameCount = 0;
let galaxyLevel = 1;

const galaxyNames = ["Alpha Quadrant", "Beta System", "Gamma Nebula", "Delta Void", "Epsilon Rift", "Zeta Cluster"];
const galaxyImages = [
    "images/alpha_quadrant.png",
    "images/beta_system.png",
    "images/gamma_nebula.png",
    "images/delta_void.png",
    "images/epsilon_rift.png",
    "images/zeta_cluster.png"
];

function setGalaxyBackground() {
    let index = (galaxyLevel - 1) % galaxyImages.length;
    document.getElementById('galaxy-bg').style.backgroundImage = `url('${galaxyImages[index]}')`;
}

// Input mapping
const keys = { w: false, a: false, s: false, d: false, ArrowUp: false, ArrowLeft: false, ArrowRight: false, " ": false };
window.addEventListener('keydown', e => {
    if (keys.hasOwnProperty(e.key)) keys[e.key] = true;
    if (e.key.toLowerCase() === 'n') warpToNextGalaxy(); // Debug hotkey to skip galaxy
});
window.addEventListener('keyup', e => {
    if (keys.hasOwnProperty(e.key)) keys[e.key] = false;
});

// --- PERSISTENCE & ECONOMY ---
const defaultData = {
    totalCrystals: 0,
    highScore: 0,
    upgrades: { speed: 0, fireRate: 0, shield: 0 }
};

let savedData = JSON.parse(localStorage.getItem('galaxyShooterData'));
if (!savedData) {
    savedData = defaultData;
} else if (!savedData.upgrades) {
    savedData.upgrades = defaultData.upgrades;
}

const UPGRADE_COSTS = {
    speed: [10, 25, 50, 100, 250],      // max lvl 5
    fireRate: [15, 30, 60, 120, 300],   // max lvl 5
    shield: [20, 40, 80, 150, 350]      // max lvl 5
};

function saveData() {
    localStorage.setItem('galaxyShooterData', JSON.stringify(savedData));
}

// --- ENTITIES LISTS ---
let projectiles = [];
let particles = [];
let asteroids = [];
let ufos = [];
let aliens = [];
let holes = [];
let crystals = [];

// --- UTILITY MATH ---
function distSq(x1, y1, x2, y2) {
    return (x2 - x1) * (x2 - x1) + (y2 - y1) * (y2 - y1);
}
function triggerScreenShake(intensity) {
    shakeAmount = Math.max(shakeAmount, intensity);
}

// --- PARALLAX STARFIELD ---
class Star {
    constructor(layer) {
        this.x = Math.random() * canvas.width;
        this.y = Math.random() * canvas.height;
        this.layer = layer; // 1 (bg), 2 (mid), 3 (fg)
        this.size = layer * 0.8;
        this.speed = layer * 0.2;
    }
    update(pVx, pVy) {
        // Parallax depth calculation
        this.x -= (pVx * this.layer * 0.1) + this.speed;
        this.y -= (pVy * this.layer * 0.1);
        
        // Wrap stars
        if (this.x < 0) this.x = canvas.width;
        if (this.x > canvas.width) this.x = 0;
        if (this.y < 0) this.y = canvas.height;
        if (this.y > canvas.height) this.y = 0;
    }
    draw() {
        ctx.fillStyle = `rgba(255, 255, 255, ${this.layer * 0.3})`;
        ctx.fillRect(this.x, this.y, this.size, this.size);
    }
}
let stars = [];
for(let i=0; i<150; i++) stars.push(new Star(1));
for(let i=0; i<100; i++) stars.push(new Star(2));
for(let i=0; i<50; i++) stars.push(new Star(3));


// --- PHYSICS ENGINE: GRAVITY & ANTIGRAVITY ---
function applyForces(entity) {
    holes.forEach(hole => {
        let dx = hole.x - entity.x;
        let dy = hole.y - entity.y;
        let dSq = dx*dx + dy*dy;
        let dist = Math.sqrt(dSq);
        
        if (dist < 5) dist = 5; // Prevent singularity
        
        let dirX = dx / dist;
        let dirY = dy / dist;
        
        if (hole.type === 'black') {
            // Attraction vector
            let force = hole.strength / (dist * 0.05); 
            entity.vx += dirX * force;
            entity.vy += dirY * force;
            
            // Event horizon check
            if (entity === player && dist < hole.radius + 15) {
                warpToNextGalaxy();
            } else if (entity !== player && dist < hole.radius) {
                if (entity.dead !== undefined) entity.dead = true;
                if (entity.life !== undefined) entity.life = 0;
            }
        } else if (hole.type === 'white') {
            // Repulsion vector
            let force = hole.strength / (dist * 0.3); // Further increased divisor to slow down push
            if (force > 0.8) force = 0.8; // Reduced cap
            entity.vx -= dirX * force;
            entity.vy -= dirY * force;
        }
    });
}


// --- CORE CLASSES ---

class Player {
    constructor() {
        this.reset();
    }
    
    reset() {
        this.x = canvas.width / 2;
        this.y = canvas.height / 2;
        this.vx = 0;
        this.vy = 0;
        this.angle = -Math.PI / 2;
        this.radius = 15;
        this.maxHealth = 100;
        this.health = this.maxHealth;
        this.maxShield = savedData.upgrades.shield * 30; // Up to 150 shield
        this.shield = this.maxShield;
        
        this.thrustPower = 0.2 + (savedData.upgrades.speed * 0.08);
        this.friction = 0.98; // Ice-like drift
        this.rotationSpeed = 0.08;
        
        this.fireRate = 20 - (savedData.upgrades.fireRate * 3); // Base 20, max 5 frames/shot
        if (this.fireRate < 5) this.fireRate = 5;
        this.fireCooldown = 0;
    }
    
    update() {
        if (gameState !== 'playing') return;
        
        // Rotation
        if (keys.a || keys.ArrowLeft) this.angle -= this.rotationSpeed;
        if (keys.d || keys.ArrowRight) this.angle += this.rotationSpeed;
        
        // Thrust
        if (keys.w || keys.ArrowUp) {
            this.vx += Math.cos(this.angle) * this.thrustPower;
            this.vy += Math.sin(this.angle) * this.thrustPower;
            
            // Thrust particles
            if (Math.random() < 0.6) {
                particles.push(new Particle(
                    this.x - Math.cos(this.angle) * this.radius,
                    this.y - Math.sin(this.angle) * this.radius,
                    -Math.cos(this.angle) * 3 + (Math.random() - 0.5),
                    -Math.sin(this.angle) * 3 + (Math.random() - 0.5),
                    '#0ff', 25
                ));
            }
        }
        
        // Physics
        this.vx *= this.friction;
        this.vy *= this.friction;
        this.x += this.vx;
        this.y += this.vy;
        
        applyForces(this);
        
        // Screen wrap
        if (this.x < -this.radius) this.x = canvas.width + this.radius;
        if (this.x > canvas.width + this.radius) this.x = -this.radius;
        if (this.y < -this.radius) this.y = canvas.height + this.radius;
        if (this.y > canvas.height + this.radius) this.y = -this.radius;
        
        // Shooting
        if (this.fireCooldown > 0) this.fireCooldown--;
        if (keys[" "] && this.fireCooldown <= 0) {
            projectiles.push(new Projectile(
                this.x + Math.cos(this.angle) * this.radius,
                this.y + Math.sin(this.angle) * this.radius,
                Math.cos(this.angle) * 12 + this.vx, // Adds momentum
                Math.sin(this.angle) * 12 + this.vy,
                false
            ));
            this.fireCooldown = this.fireRate;
            
            // Small recoil
            this.vx -= Math.cos(this.angle) * 0.5;
            this.vy -= Math.sin(this.angle) * 0.5;
        }
    }
    
    draw() {
        ctx.save();
        ctx.translate(this.x, this.y);
        ctx.rotate(this.angle);
        
        // Shield Rendering
        if (this.shield > 0) {
            ctx.beginPath();
            ctx.arc(0, 0, this.radius + 15, 0, Math.PI * 2);
            ctx.strokeStyle = `rgba(0, 150, 255, ${0.4 + 0.6 * (this.shield / this.maxShield)})`;
            ctx.lineWidth = 3;
            ctx.stroke();
            // glow
            ctx.shadowBlur = 15;
            ctx.shadowColor = '#00f';
            ctx.stroke();
            ctx.shadowBlur = 0;
        }
        
        // Rocket Emoji
        ctx.font = (this.radius * 2.5) + 'px Arial';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        
        // The 🚀 emoji naturally points top-right (rotated -45 deg from right)
        // We rotate the context by 45 deg (Math.PI / 4) so it points straight right (0 deg)
        ctx.save();
        ctx.rotate(Math.PI / 4);
        ctx.fillText('🚀', 0, 0);
        ctx.restore();
        
        ctx.restore();
    }
    
    takeDamage(amount) {
        if (gameState !== 'playing') return;
        
        if (this.shield > 0) {
            this.shield -= amount;
            if (this.shield < 0) {
                this.health += this.shield; // Overflow to hull
                this.shield = 0;
            }
            triggerScreenShake(amount * 0.5);
        } else {
            this.health -= amount;
            triggerScreenShake(amount * 1.5);
            // Hull damage particles
            for(let i=0; i<5; i++) particles.push(new Particle(this.x, this.y, (Math.random()-0.5)*5, (Math.random()-0.5)*5, '#f00', 30));
        }
        
        if (this.health <= 0) {
            triggerGameOver();
        }
    }
}

class Projectile {
    constructor(x, y, vx, vy, isEnemy) {
        this.x = x;
        this.y = y;
        this.vx = vx;
        this.vy = vy;
        this.isEnemy = isEnemy;
        this.life = 80;
        this.radius = 3;
    }
    update() {
        this.x += this.vx;
        this.y += this.vy;
        this.life--;
        // Screen wrap
        if (this.x < 0) this.x = canvas.width;
        if (this.x > canvas.width) this.x = 0;
        if (this.y < 0) this.y = canvas.height;
        if (this.y > canvas.height) this.y = 0;
    }
    draw() {
        ctx.beginPath();
        ctx.arc(this.x, this.y, this.radius, 0, Math.PI * 2);
        ctx.fillStyle = this.isEnemy ? '#f00' : '#0ff';
        ctx.fill();
        ctx.shadowBlur = 10;
        ctx.shadowColor = this.isEnemy ? '#f00' : '#0ff';
        ctx.fill();
        ctx.shadowBlur = 0;
    }
}

class Particle {
    constructor(x, y, vx, vy, color, life) {
        this.x = x;
        this.y = y;
        this.vx = vx;
        this.vy = vy;
        this.color = color;
        this.maxLife = life;
        this.life = life;
        this.size = Math.random() * 3 + 2;
    }
    update() {
        this.x += this.vx;
        this.y += this.vy;
        this.life--;
    }
    draw() {
        ctx.save();
        ctx.globalAlpha = Math.max(0, this.life / this.maxLife);
        ctx.fillStyle = this.color;
        let s = this.size * (this.life / this.maxLife);
        ctx.fillRect(this.x - s/2, this.y - s/2, s, s); // 8-bit aesthetic
        ctx.restore();
    }
}

// --- ENEMIES ---

class Asteroid {
    constructor(x, y, size) {
        this.x = x;
        this.y = y;
        this.size = size; // 3: large, 2: medium, 1: small
        this.radius = size * 12; // Decreased size
        let speedMult = 5 - size; // Smaller is faster
        this.vx = (Math.random() - 0.5) * speedMult;
        this.vy = (Math.random() - 0.5) * speedMult;
        this.angle = Math.random() * Math.PI * 2;
        this.rotSpeed = (Math.random() - 0.5) * 0.05;
        this.dead = false;
        this.health = size * 2;
        
        // Generate rocky vertices
        this.vertices = [];
        let points = 6 + Math.random() * 4;
        for (let i = 0; i < points; i++) {
            let offset = 0.7 + Math.random() * 0.6;
            this.vertices.push({
                x: Math.cos(i * Math.PI * 2 / points) * this.radius * offset,
                y: Math.sin(i * Math.PI * 2 / points) * this.radius * offset
            });
        }
    }
    update() {
        this.x += this.vx;
        this.y += this.vy;
        this.angle += this.rotSpeed;
        
        applyForces(this);
        
        // Wrap
        if (this.x < -this.radius) this.x = canvas.width + this.radius;
        if (this.x > canvas.width + this.radius) this.x = -this.radius;
        if (this.y < -this.radius) this.y = canvas.height + this.radius;
        if (this.y > canvas.height + this.radius) this.y = -this.radius;
    }
    draw() {
        ctx.save();
        ctx.translate(this.x, this.y);
        ctx.rotate(this.angle);
        ctx.strokeStyle = '#888';
        ctx.lineWidth = 2;
        
        ctx.beginPath();
        ctx.moveTo(this.vertices[0].x, this.vertices[0].y);
        for(let i=1; i<this.vertices.length; i++) {
            ctx.lineTo(this.vertices[i].x, this.vertices[i].y);
        }
        ctx.closePath();
        
        ctx.stroke();
        ctx.fillStyle = '#1a1a1a';
        ctx.fill();
        ctx.restore();
    }
    split() {
        this.dead = true;
        // Explode into 8-bit particles
        for(let i=0; i<8 * this.size; i++) {
            particles.push(new Particle(this.x, this.y, (Math.random()-0.5)*6, (Math.random()-0.5)*6, '#888', 30));
        }
        triggerScreenShake(this.size * 2);
        
        if (this.size > 1) {
            // Split into 2 smaller asteroids
            for(let i=0; i<2; i++) {
                asteroids.push(new Asteroid(this.x, this.y, this.size - 1));
            }
        }
        
        // Crystal drops
        if (this.size === 1 || Math.random() < 0.3) {
            crystals.push(new Crystal(this.x, this.y, this.size * 2));
        }
        
        score += this.size * 50;
    }
}

class UFO {
    constructor(x, y) {
        this.x = x;
        this.y = y;
        this.vx = (Math.random() - 0.5) * 3;
        this.vy = (Math.random() - 0.5) * 3;
        this.radius = 22;
        this.dead = false;
        this.health = 2; // Reduced from 8 to die faster
        this.fireCooldown = 120;
        this.changeDirTimer = 100;
    }
    update() {
        this.changeDirTimer--;
        if (this.changeDirTimer <= 0) {
            this.vx = (Math.random() - 0.5) * 4;
            this.vy = (Math.random() - 0.5) * 4;
            this.changeDirTimer = 60 + Math.random() * 80;
        }
        this.x += this.vx;
        this.y += this.vy;
        
        applyForces(this);
        
        if (this.x < -this.radius) this.x = canvas.width + this.radius;
        if (this.x > canvas.width + this.radius) this.x = -this.radius;
        if (this.y < -this.radius) this.y = canvas.height + this.radius;
        if (this.y > canvas.height + this.radius) this.y = -this.radius;
        
        this.fireCooldown--;
        if (this.fireCooldown <= 0) {
            // Shoot at player
            let dx = player.x - this.x;
            let dy = player.y - this.y;
            let angle = Math.atan2(dy, dx);
            projectiles.push(new Projectile(
                this.x + Math.cos(angle)*this.radius,
                this.y + Math.sin(angle)*this.radius,
                Math.cos(angle)*6,
                Math.sin(angle)*6,
                true
            ));
            this.fireCooldown = 100 - (galaxyLevel * 5); // Shoots faster in higher galaxies
        }
    }
    draw() {
        ctx.save();
        ctx.translate(this.x, this.y);
        
        // Base ellipse
        ctx.beginPath();
        ctx.ellipse(0, 5, this.radius, this.radius * 0.4, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#222';
        ctx.fill();
        ctx.strokeStyle = '#f0f';
        ctx.lineWidth = 2;
        ctx.stroke();
        
        // Glass dome
        ctx.beginPath();
        ctx.arc(0, -2, this.radius * 0.6, Math.PI, 0);
        ctx.fillStyle = 'rgba(0, 255, 255, 0.4)';
        ctx.fill();
        ctx.strokeStyle = '#0ff';
        ctx.stroke();
        
        // Pulsing core
        ctx.beginPath();
        ctx.arc(0, 5, 4, 0, Math.PI*2);
        ctx.fillStyle = (frameCount % 20 < 10) ? '#f0f' : '#fff';
        ctx.fill();
        
        ctx.restore();
    }
    die() {
        this.dead = true;
        for(let i=0; i<30; i++) particles.push(new Particle(this.x, this.y, (Math.random()-0.5)*8, (Math.random()-0.5)*8, '#f0f', 40));
        triggerScreenShake(8);
        crystals.push(new Crystal(this.x, this.y, 10));
        score += 300;
    }
}

class RareAlien {
    constructor(x, y) {
        this.x = x;
        this.y = y;
        this.dir = Math.random() > 0.5 ? 1 : -1;
        this.vx = this.dir * 6; // Very fast
        this.vy = 0;
        this.radius = 18;
        this.dead = false;
        this.health = 4; // Reduced from 20 to die faster
    }
    update() {
        this.x += this.vx;
        // Erratic sine wave movement
        this.vy = Math.sin(frameCount * 0.1) * 8;
        this.y += this.vy;
        
        applyForces(this);
        
        // If it crosses the whole screen, it escapes
        if ((this.dir === 1 && this.x > canvas.width + 100) || 
            (this.dir === -1 && this.x < -100)) {
            this.dead = true; 
        }
    }
    draw() {
        ctx.save();
        ctx.translate(this.x, this.y);
        ctx.rotate(frameCount * 0.2);
        
        // Star shape
        ctx.beginPath();
        for (let i = 0; i < 5; i++) {
            ctx.lineTo(Math.cos((i * 4) * Math.PI / 5) * this.radius, 
                       Math.sin((i * 4) * Math.PI / 5) * this.radius);
        }
        ctx.closePath();
        
        ctx.fillStyle = '#ff0';
        ctx.fill();
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2;
        ctx.stroke();
        
        ctx.shadowBlur = 20;
        ctx.shadowColor = '#ff0';
        ctx.stroke();
        ctx.shadowBlur = 0;
        
        ctx.restore();
    }
    die() {
        this.dead = true;
        for(let i=0; i<50; i++) particles.push(new Particle(this.x, this.y, (Math.random()-0.5)*12, (Math.random()-0.5)*12, '#ff0', 50));
        triggerScreenShake(15);
        // Drops lots of crystals
        for(let i=0; i<5; i++) crystals.push(new Crystal(this.x + (Math.random()-0.5)*30, this.y + (Math.random()-0.5)*30, 15));
        score += 1000;
    }
}

// --- GRAVITY ANOMALIES ---
class GravityHole {
    constructor(x, y, type) {
        this.x = x;
        this.y = y;
        this.type = type; // 'black' or 'white'
        this.radius = type === 'black' ? 60 : 45;
        this.strength = type === 'black' ? 2.5 : 4.0;
        this.life = 1200; // Lives for a while then vanishes
    }
    update() {
        this.life--;
    }
    draw() {
        ctx.save();
        ctx.translate(this.x, this.y);
        
        let grad = ctx.createRadialGradient(0, 0, 0, 0, 0, this.radius);
        if (this.type === 'black') {
            grad.addColorStop(0, '#000');
            grad.addColorStop(0.3, '#300060');
            grad.addColorStop(1, 'transparent');
            ctx.rotate(frameCount * 0.05); // Spin
        } else {
            grad.addColorStop(0, '#fff');
            grad.addColorStop(0.3, '#00ffff');
            grad.addColorStop(1, 'transparent');
            ctx.rotate(-frameCount * 0.05); // Reverse spin
        }
        
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, this.radius, 0, Math.PI * 2);
        ctx.fill();
        
        // Motion graphics swirl rings
        ctx.strokeStyle = this.type === 'black' ? '#8000ff' : '#00ffff';
        ctx.lineWidth = 2;
        for (let i = 0; i < 3; i++) {
            ctx.beginPath();
            let r = this.radius * 0.8 * (0.5 + 0.5 * Math.sin(frameCount * 0.05 + i * Math.PI));
            ctx.arc(0, 0, r, i * Math.PI, i * Math.PI + Math.PI * 1.5);
            ctx.stroke();
        }
        
        ctx.restore();
    }
}

// --- LOOT ---
class Crystal {
    constructor(x, y, value) {
        this.x = x;
        this.y = y;
        this.value = value;
        this.life = 800;
        this.vx = (Math.random() - 0.5) * 4;
        this.vy = (Math.random() - 0.5) * 4;
    }
    update() {
        this.life--;
        this.x += this.vx;
        this.y += this.vy;
        this.vx *= 0.98;
        this.vy *= 0.98;
        applyForces(this);
    }
    draw() {
        ctx.save();
        ctx.translate(this.x, this.y);
        ctx.rotate(frameCount * 0.05);
        
        // Pulse size
        let scale = 1 + 0.2 * Math.sin(frameCount * 0.2);
        ctx.scale(scale, scale);
        
        // Diamond shape
        ctx.beginPath();
        ctx.moveTo(0, -10);
        ctx.lineTo(8, 0);
        ctx.lineTo(0, 10);
        ctx.lineTo(-8, 0);
        ctx.closePath();
        
        ctx.fillStyle = '#f0f';
        ctx.fill();
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1;
        ctx.stroke();
        
        // Fading out visually
        if (this.life < 100) {
            ctx.globalAlpha = this.life / 100;
        }
        
        ctx.restore();
    }
}


// --- SYSTEMS & LOGIC ---

let player = new Player();

function spawnEntities() {
    // Difficulty scales slightly with galaxyLevel
    let mult = 1 + (galaxyLevel * 0.2);
    
    if (Math.random() < 0.015 * mult && asteroids.length < 8) {
        let side = Math.floor(Math.random() * 4);
        let x, y;
        if (side === 0) { x = Math.random() * canvas.width; y = -50; } // top
        else if (side === 1) { x = canvas.width + 50; y = Math.random() * canvas.height; } // right
        else if (side === 2) { x = Math.random() * canvas.width; y = canvas.height + 50; } // bottom
        else { x = -50; y = Math.random() * canvas.height; } // left
        
        asteroids.push(new Asteroid(x, y, 3));
    }
    if (Math.random() < 0.005 * mult && ufos.length < 3) {
        ufos.push(new UFO(Math.random() * canvas.width, -50));
    }
    if (Math.random() < 0.001) {
        aliens.push(new RareAlien(Math.random() > 0.5 ? -50 : canvas.width + 50, Math.random() * canvas.height));
    }
    if (Math.random() < 0.0003 && holes.length < 2) {
        holes.push(new GravityHole(Math.random() * canvas.width, Math.random() * canvas.height, 'black'));
    }
    if (Math.random() < 0.0008 && holes.length < 2) {
        holes.push(new GravityHole(Math.random() * canvas.width, Math.random() * canvas.height, 'white'));
    }
}

function checkCollisions() {
    // Projectiles hitting enemies
    projectiles.filter(p => !p.isEnemy).forEach(p => {
        asteroids.forEach(a => {
            if (distSq(p.x, p.y, a.x, a.y) < (a.radius + p.radius) ** 2) {
                p.life = 0;
                a.health--;
                if (a.health <= 0 && !a.dead) a.split();
            }
        });
        ufos.forEach(u => {
            if (distSq(p.x, p.y, u.x, u.y) < (u.radius + p.radius) ** 2) {
                p.life = 0;
                u.health--;
                if (u.health <= 0 && !u.dead) u.die();
            }
        });
        aliens.forEach(al => {
            if (distSq(p.x, p.y, al.x, al.y) < (al.radius + p.radius) ** 2) {
                p.life = 0;
                al.health--;
                if (al.health <= 0 && !al.dead) al.die();
            }
        });
    });
    
    // Enemy projectiles hitting player
    projectiles.filter(p => p.isEnemy).forEach(p => {
        let hitRadius = player.shield > 0 ? player.radius + 10 : player.radius;
        if (distSq(p.x, p.y, player.x, player.y) < (hitRadius + p.radius) ** 2) {
            p.life = 0;
            // Bullet damage: 7 to 12% health
            let damage = 7 + Math.random() * 5;
            player.takeDamage(damage);
        }
    });
    
    // Player crashing into enemies
    let checkPlayerHit = (entity, getDamage) => {
        let hitRadius = player.shield > 0 ? player.radius + 10 : player.radius;
        if (distSq(entity.x, entity.y, player.x, player.y) < (hitRadius + entity.radius) ** 2 && !entity.dead) {
            let dmg = typeof getDamage === 'function' ? getDamage() : getDamage;
            player.takeDamage(dmg);
            
            // Push player back
            let angle = Math.atan2(player.y - entity.y, player.x - entity.x);
            player.vx += Math.cos(angle) * 10;
            player.vy += Math.sin(angle) * 10;
            
            if (entity.split) entity.split();
            else if (entity.die) entity.die();
        }
    };
    
    asteroids.forEach(a => checkPlayerHit(a, () => 30 + Math.random() * 10)); // Asteroid crash damage: 30-40% health
    ufos.forEach(u => checkPlayerHit(u, 30));
    aliens.forEach(al => checkPlayerHit(al, 40));
    
    // Player collecting crystals
    crystals.forEach(c => {
        if (distSq(c.x, c.y, player.x, player.y) < (player.radius + 20) ** 2) {
            c.life = 0;
            sessionCrystals += c.value;
            savedData.totalCrystals += c.value;
            saveData();
            updateHUD();
            // Collection spark
            for(let i=0; i<5; i++) particles.push(new Particle(c.x, c.y, (Math.random()-0.5)*3, (Math.random()-0.5)*3, '#f0f', 15));
        }
    });
}

function warpToNextGalaxy() {
    if (gameState !== 'playing') return;
    
    gameState = 'warping';
    document.getElementById('warp-overlay').classList.remove('hidden');
    galaxyLevel++;
    document.getElementById('galaxy-name').innerText = galaxyNames[(galaxyLevel - 1) % galaxyNames.length];
    setGalaxyBackground();
    
    // Warp bonus
    score += 5000;
    savedData.totalCrystals += 50;
    sessionCrystals += 50;
    saveData();
    updateHUD();
    
    setTimeout(() => {
        resetMap();
        gameState = 'playing';
        document.getElementById('warp-overlay').classList.add('hidden');
    }, 2500);
}

function resetMap() {
    asteroids = [];
    ufos = [];
    aliens = [];
    holes = [];
    crystals = [];
    projectiles = [];
    particles = [];
    
    player.x = canvas.width / 2;
    player.y = canvas.height / 2;
    player.vx = 0;
    player.vy = 0;
    
    // Spawn initial asteroids
    for(let i=0; i<4 + galaxyLevel; i++) {
        let x, y;
        // Ensure they don't spawn right on top of player
        do {
            x = Math.random() * canvas.width;
            y = Math.random() * canvas.height;
        } while(distSq(x, y, player.x, player.y) < 40000);
        asteroids.push(new Asteroid(x, y, 3));
    }
}

function triggerGameOver() {
    gameState = 'gameover';
    
    // Massive explosion
    for(let i=0; i<150; i++) particles.push(new Particle(player.x, player.y, (Math.random()-0.5)*15, (Math.random()-0.5)*15, '#fff', 80));
    for(let i=0; i<50; i++) particles.push(new Particle(player.x, player.y, (Math.random()-0.5)*10, (Math.random()-0.5)*10, '#f00', 80));
    
    triggerScreenShake(30);
    
    if (score > savedData.highScore) {
        savedData.highScore = score;
        saveData();
    }
    
    setTimeout(() => {
        document.getElementById('shop-overlay').classList.remove('hidden');
        updateShopUI();
    }, 2000);
}


// --- DOM UI UPDATES ---

function updateHUD() {
    document.getElementById('score').innerText = score;
    document.getElementById('high-score').innerText = savedData.highScore;
    document.getElementById('crystals').innerText = sessionCrystals;
    
    document.getElementById('health-bar').style.width = Math.max(0, (player.health / player.maxHealth) * 100) + '%';
    
    if (player.maxShield > 0) {
        document.getElementById('shield-bar').style.width = Math.max(0, (player.shield / player.maxShield) * 100) + '%';
    } else {
        document.getElementById('shield-bar').style.width = '0%';
    }
}

function updateShopUI() {
    document.getElementById('shop-crystals').innerText = savedData.totalCrystals;
    
    ['speed', 'fireRate', 'shield'].forEach(stat => {
        let lvl = savedData.upgrades[stat];
        document.getElementById(`lvl-${stat}`).innerText = lvl;
        let btn = document.getElementById(`btn-upgrade-${stat}`);
        let costSpan = document.getElementById(`cost-${stat}`);
        
        if (lvl < UPGRADE_COSTS[stat].length) {
            let cost = UPGRADE_COSTS[stat][lvl];
            costSpan.innerText = cost;
            btn.disabled = savedData.totalCrystals < cost;
            btn.innerHTML = `UPGRADE <br> (${cost} <span class="crystal-icon">♦</span>)`;
        } else {
            costSpan.innerText = 'MAX';
            btn.disabled = true;
            btn.innerHTML = 'MAX LEVEL';
            btn.style.borderColor = '#555';
        }
    });
}

// Shop Events
['speed', 'fireRate', 'shield'].forEach(stat => {
    document.getElementById(`btn-upgrade-${stat}`).addEventListener('click', () => {
        let lvl = savedData.upgrades[stat];
        if (lvl < UPGRADE_COSTS[stat].length) {
            let cost = UPGRADE_COSTS[stat][lvl];
            if (savedData.totalCrystals >= cost) {
                savedData.totalCrystals -= cost;
                savedData.upgrades[stat]++;
                saveData();
                updateShopUI();
            }
        }
    });
});

document.getElementById('btn-restart').addEventListener('click', () => {
    document.getElementById('shop-overlay').classList.add('hidden');
    score = 0;
    sessionCrystals = 0;
    galaxyLevel = 1;
    document.getElementById('galaxy-name').innerText = galaxyNames[0];
    player.reset();
    resetMap();
    gameState = 'playing';
    updateHUD();
});


// --- MAIN LOOP ---

function loop() {
    requestAnimationFrame(loop);
    
    // Clear canvas so the GIF background shows through
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    
    ctx.save();
    
    // Apply Screen Shake
    if (shakeAmount > 0.5) {
        let sx = (Math.random() - 0.5) * shakeAmount;
        let sy = (Math.random() - 0.5) * shakeAmount;
        ctx.translate(sx, sy);
        shakeAmount *= 0.9; // decay
    }
    
    // 1. Render Stars
    stars.forEach(s => {
        s.update(player.vx, player.vy);
        s.draw();
    });
    
    if (gameState === 'playing') {
        player.update();
        spawnEntities();
        checkCollisions();
    }
    
    // 2. Update & Draw Arrays
    // We loop backwards to safely splice elements
    
    for(let i = holes.length - 1; i >= 0; i--) {
        if (gameState === 'playing') holes[i].update();
        holes[i].draw();
        if (holes[i].life <= 0) holes.splice(i, 1);
    }
    
    for(let i = crystals.length - 1; i >= 0; i--) {
        if (gameState === 'playing') crystals[i].update();
        crystals[i].draw();
        if (crystals[i].life <= 0) crystals.splice(i, 1);
    }
    
    for(let i = asteroids.length - 1; i >= 0; i--) {
        if (gameState === 'playing' || gameState === 'start') asteroids[i].update();
        asteroids[i].draw();
        if (asteroids[i].dead) asteroids.splice(i, 1);
    }
    
    for(let i = ufos.length - 1; i >= 0; i--) {
        if (gameState === 'playing') ufos[i].update();
        ufos[i].draw();
        if (ufos[i].dead) ufos.splice(i, 1);
    }
    
    for(let i = aliens.length - 1; i >= 0; i--) {
        if (gameState === 'playing') aliens[i].update();
        aliens[i].draw();
        if (aliens[i].dead) aliens.splice(i, 1);
    }
    
    for(let i = projectiles.length - 1; i >= 0; i--) {
        if (gameState === 'playing') projectiles[i].update();
        projectiles[i].draw();
        if (projectiles[i].life <= 0) projectiles.splice(i, 1);
    }
    
    if (gameState === 'playing' || gameState === 'warping') {
        player.draw();
    }
    
    for(let i = particles.length - 1; i >= 0; i--) {
        particles[i].update();
        particles[i].draw();
        if (particles[i].life <= 0) particles.splice(i, 1);
    }
    
    ctx.restore();
    
    if (gameState === 'playing') {
        updateHUD();
    }
    
    frameCount++;
}

// INITIALIZE
document.getElementById('galaxy-name').innerText = galaxyNames[0];
setGalaxyBackground();

document.getElementById('btn-start').addEventListener('click', () => {
    document.getElementById('start-overlay').classList.add('hidden');
    document.getElementById('ui-layer').classList.remove('hidden');
    gameState = 'playing';
});

updateHUD();
resetMap();
loop();
