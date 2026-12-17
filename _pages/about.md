---
permalink: /
title: "Wenwu Tang"
excerpt: "Welcome to my homepage! 👋"
author_profile: true
header:
  overlay_images: 
    - hero-qingdao-panorama.webp?v=20261112-photo
    - hero-stuttgart-panorama.webp?v=20261112-photo
    - hero-graz-panorama.webp?v=20261112-photo
  overlay_filter: 0.2
redirect_from: 
  - /about/
  - /about.html
---

<div class="home-intro">
  <p>I am a Ph.D. student at <a href="https://www.tugraz.at/home">TU Graz</a>, supervised by <a href="https://sites.google.com/view/olgasaukh/home">Prof. Olga Saukh</a> at the <a href="https://www.tugraz.at/en/arbeitsgruppen/iti-teams/elss/team-contact">Embedded Learning and Sensing Systems (ELSS) Group</a>, Institute for Technical Informatics, TU Graz, Austria.</p>
  <p>Previously, I completed my Master's degree in Electromobility at the <a href="https://www.uni-stuttgart.de/en/">University of Stuttgart</a>, Germany, supervised by <a href="https://www.iss.uni-stuttgart.de/institut/team/Yang-00004/">Prof. Bin Yang</a> at the <a href="https://www.iss.uni-stuttgart.de/">Institute of Signal Processing and System Theory</a>. I received my Bachelor's degree from <a href="https://english.upc.edu.cn/">China University of Petroleum</a> in Qingdao, China.</p>
  <div class="home-focus" aria-label="Research interests">
    <span>Generative Models</span>
    <span>Efficient Machine Learning</span>
    <span>Model Compression</span>
    <span>Edge AI</span>
  </div>
</div>

<section id="news" class="home-section">
  <div class="home-section__header">
    <h2>News</h2>
    <span class="home-section__eyebrow">Latest updates</span>
  </div>

<ul class="news-list">
  <li><span class="news-date">Dec. 2026</span><span>Three papers accepted at <a href="https://iclr.cc/">ICLR 2027</a>: <a href="https://twwinde.github.io/reseed-project-page/"><span class="news-highlight">ReSeed</span></a>, <a href="https://wangdongdong.wang/publication/golden-path/"><span class="news-highlight">The Golden Path Hypothesis</span></a>, and <a href="https://arxiv.org/abs/2606.28932"><span class="news-highlight">DLR</span></a>.</span></li>
  <li><span class="news-date">Jan. 2026</span><span>Our paper <span class="news-highlight">GRAIL: Post-hoc Compensation by Linear Reconstruction for Compressed Networks</span> was accepted at <a href="https://cpal.cc/">CPAL'26</a>.</span></li>
  <li><span class="news-date">Sep. 2025</span><span>I started my Ph.D. at TU Graz, Austria.</span></li>
</ul>
</section>

<section id="publications" class="home-section">
  <div class="home-section__header">
    <h2>Publications</h2>
    <span class="home-section__eyebrow">Selected research</span>
  </div>
{% for post in site.publications reversed %}
  {% include archive-single.html %}
{% endfor %}
</section>

<section id="blog" class="home-section">
  <div class="home-section__header">
    <h2>Blog</h2>
    <span class="home-section__eyebrow">Notes &amp; ideas</span>
  </div>
  <div class="blog-grid">
    <a class="blog-card" href="https://twwinde.github.io/mobilediffuser-project-page/"><span class="blog-card__meta">Project</span><span class="blog-card__title">MobileDiffuser project page: Diffusion Models on the iPhone Neural Engine</span></a>
    <a class="blog-card" href="/posts/2025/08/blog-post-1/"><span class="blog-card__meta">Learning notes</span><span class="blog-card__title">Flow Matching and Diffusion Models</span></a>
    <a class="blog-card" href="https://twwinde.github.io/reseed-project-page/"><span class="blog-card__meta">Project</span><span class="blog-card__title">ReSeed: A First-Step Bias Restores Lost Diversity in Diffusion Model Distillation</span></a>
  </div>
</section>

<section id="languages" class="home-section">
  <div class="home-section__header">
    <h2>Languages</h2>
    <span class="home-section__eyebrow">Spoken &amp; written</span>
  </div>
  <ul class="lang-list">
    <li><span class="lang-name">Chinese</span><span class="lang-level">Native proficiency</span></li>
    <li><span class="lang-name">German</span><span class="lang-detail"><span class="lang-level"><span class="lang-cefr">C1</span>Verhandlungssicher</span><span class="lang-cert">Goethe-Zertifikat C1 (gut) · DSH-3</span></span></li>
    <li><span class="lang-name">English</span><span class="lang-level"><span class="lang-cefr">C1</span>Full professional proficiency</span></li>
  </ul>
</section>

<section id="visitor-map" class="home-section home-section--quiet">
<div class="visitor-card">
  <span class="visitor-card__label">Visitors around the world</span>
  <script type="text/javascript" id="mapmyvisitors" src="https://mapmyvisitors.com/map.js?cl=ffffff&w=a&t=n&d=SX29sULPnpyIEVjJl-Qu1xsJlgUOdgoc0ZECpMMrr6c"></script>
</div>
</section>
