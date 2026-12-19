---
id: satellite-collision
title: Uncertainty Aware Satellite Collision Avoidance
date: December 18, 2026
excerpt: We used past SGP4 errors to correct two satellite trajectories, then asked how much the collision probability depended on the uncertainty model.
readTime: 17 min read
---

A difference of about 100 metres doesn't sound like much when you're looking at an orbit. In the example we worked on, it was the difference between a predicted miss of $107.794\,\mathrm m$ and a closest separation of $4.629\,\mathrm m$. The corresponding separation from our reference trajectories was $0.286\,\mathrm m$. Once we assigned a combined radius of $10\,\mathrm m$ to the satellites, that difference mattered quite a bit.

I did this with Gayatri S. Moghe and Madhav Agrawal for Prof. Hamish Gordon's 06-623, Mathematical Modeling of Chemical Engineering Processes, at CMU. We wanted to see how far we could get with an old two-line element set (TLE) and a few minutes of recent position errors. I worked on the correction and the analysis of the corrected positions and collision probability. The part I kept coming back to was that even after we had better trajectories, there was still a lot of room to disagree about the probability.

## Putting two orbits on one clock

We took reference trajectories for Swarm A and Swarm C from ESA's Swarm Level-2 precise reduced-dynamic orbit product. These are orbit estimates derived from tracking data, with position and velocity samples every ten seconds. For the baseline, we made one SGP4 trajectory per satellite from a TLE that was about 24 hours old for A and 30 hours old for C at the selected crossing. [ESA's Swarm orbit product](https://swarm-disc.github.io/product-catalogue-tools/SW_SP3xCOM_2_.html) · [SGP4 implementation reference](https://celestrak.org/publications/AIAA/2006-6753/).

The two records came from different days. The A segment centers on January 30, 2025 at 20:54:01.692525 UTC, and the C segment on February 1 at 02:33:11.651308 UTC. We subtracted $106{,}749.958783\,\mathrm s$ from C's timestamps so that the two selected passes would share a clock. The positions at each satellite's native epochs came from the original records. This gives us a constructed encounter, with $t=0$ at the selected crossing, and says nothing about whether the real Swarm satellites came this close.

We converted the SP3 epochs from GPS time to UTC (an 18-second offset in these files). We used cubic Hermite interpolation with the SP3 positions and velocities, treated the terrestrial SP3 frame as ITRS, and transformed both the interpolated SP3 states and the SGP4 states to GCRS at their original epochs. SGP4's native output frame is TEME. We applied the time shift after those transformations. The result was 7,201 time-matched states for each satellite in each of the two tracks, sampled a second apart over two hours. [Dataset and preparation details](https://github.com/abhinavr11/satellite-collision-avoidance/tree/e14ad83beab73898361b7ffe5c403c4c2da36ce4/datasets/swarm_ac_shifted_v1).

### How much history to fit?

We tried leads of 2, 3, 4, 5 and 6 minutes and recent fitting windows of 5, 10, 15 and 30 minutes. For a candidate lead $L$ we ran rolling forecasts of length $2L$ on historical data. All the lead comparisons used the same reference prefix, ending six minutes before the crossing, so a shorter lead couldn't win by seeing more of the trajectory. We took the longest lead for which both satellites passed the correction gate and the rolling corrected RMSE was at most one quarter of the raw RMSE. The collision probability itself never entered that choice.

That gave a three-minute lead and a six-minute forecast. We refit at $t_{\mathrm{cutoff}}=-180\,\mathrm s$, using the most recent five minutes for both satellites. There were 57 minutes of history available at that point, including 3,421 samples through the cutoff. The 360 samples with $-180<t\le180\,\mathrm s$ were held out for scoring. I'll use $t$ for seconds from the synthetic crossing and $h=(t-t_{\mathrm{cutoff}})/3600$ for hours from the forecast cutoff.

![Timeline showing the selection cutoff at minus six minutes, the forecast cutoff at minus three minutes, and the held-out interval ending three minutes after the crossing.](/writings/assets/satellite-collision/forecast-window.png "The training history, the lead selection cutoff, and the six-minute test window. The two cutoffs serve different purposes.")

## Learning the SGP4 error

### Fitting the mean and spread in RTN

Subtract the SGP4 position from the reference position and express the result in radial, along-track and normal coordinates. For any position and velocity $(\mathbf r,\mathbf v)$, the basis is

$$
\begin{aligned}
\hat{\mathbf R}&=\frac{\mathbf r}{\|\mathbf r\|},
&\hat{\mathbf N}&=\frac{\mathbf r\times\mathbf v}{\|\mathbf r\times\mathbf v\|},\\
\hat{\mathbf T}&=\hat{\mathbf N}\times\hat{\mathbf R},
&U&=[\,\hat{\mathbf R}\ \hat{\mathbf T}\ \hat{\mathbf N}\,].
\end{aligned}
$$

During training the error vector is $\mathbf e_k=U_{\rm ref}(t_k)^\top[\mathbf r_{\rm ref}(t_k)-\mathbf r_{\rm SGP4}(t_k)]$. An error along the orbit is then expressed in a direction that follows the orbit, which is what we want to extrapolate. At forecast time we rotate back with $U_{\rm pred}$, built from the SGP4 state. That basis is available throughout the forecast.

For $K$ errors, the ordinary sample statistics are

$$
\begin{aligned}
\bar{\mathbf e}&=\frac{1}{K}\sum_{k=1}^K\mathbf e_k,\\
\widehat P&=\frac{1}{K-1}\sum_{k=1}^K
(\mathbf e_k-\bar{\mathbf e})(\mathbf e_k-\bar{\mathbf e})^\top.
\end{aligned}
$$

A single sample mean and covariance would miss the trend we were trying to exploit. In each direction $j$, we fitted a quadratic mean $\mu_j$ and a quadratic standard deviation $\sigma_j$ separately. With $x$ in hours from the start of the fit, the mean is $c_0+c_1x+c_2x^2$ and the spread is $s_0+s_1x+s_2x^2$. We used $s_0>0$ and $s_1,s_2\ge0$ on the nonnegative $x$ domain. The objective in each direction is the Gaussian negative log likelihood up to a constant,

$$
\min_{c,s}\ \sum_k \left[
\log\sigma_j(x_k)
+\frac{(e_{k,j}-\mu_j(x_k))^2}{2\sigma_j(x_k)^2}
\right].
$$

For a given spread, the mean fit is weighted least squares with weights $\sigma_j(x_k)^{-2}$. In code we divide the design rows and observations by their standard deviations and solve the resulting least-squares problem. Here's one evaluation of the objective for a single direction, with errors $e$ at times $x$ and a proposed spread coefficient vector $s$.

```python
X = np.column_stack((np.ones_like(x), x, x**2))
sigma = X @ s
c = np.linalg.lstsq(X / sigma[:, None], e / sigma, rcond=None)[0]
residual = e - X @ c
nll = np.sum(np.log(sigma) + 0.5 * (residual / sigma)**2)
```

A bounded optimization over $s$ completes the fit. If the fit starts $a$ hours before the cutoff, then $x=h+a$. The coefficients about the cutoff follow by expanding the same polynomial,

$$
(c'_0,c'_1,c'_2)=
(c_0+c_1a+c_2a^2,\ c_1+2c_2a,\ c_2).
$$

The spread coefficients translate the same way. The implementation evaluates both curves with the original $x=h+a$ to avoid numerical cancellation.

The in-window residuals can be very small for these smooth arcs. To estimate forecast spread, we used rolling prediction errors within training. Let $u_{k,j}=(e^{\rm pred}_{k,j}-\widehat\mu_{k,j})/\widehat\sigma_{k,j}$ be the standardized error from an earlier forecast, where $e^{\rm pred}_{k,j}$ is measured against its validation reference in the predicted RTN frame. For each component we inflate the fitted spread by $\lambda_j=\max(1,\sqrt{\operatorname{mean}_k u_{k,j}^2})$. We estimate the correlation matrix $\Gamma$ from these errors, floor its eigenvalues at $10^{-6}$, and rescale it to unit diagonal. Putting the scales and correlations together gives

$$
\begin{aligned}
D(h)&=\operatorname{diag}\bigl(\lambda_j\sigma_j(h+a)\bigr),\\
P(h)&=D(h)\,\Gamma\,D(h).
\end{aligned}
$$

Here $P_{jj}$ is in square metres. Its square root is the projected standard deviation in metres. For a fitting window to pass validation, the shrunken correction had to lower RMSE and improve at least 99% of positions in every rolling fold. Among passing windows we took the one with lowest pooled corrected RMSE. The final spreads still come from one orbit history per satellite, so how well they characterize another encounter is an open question.

### Deciding whether to apply the correction

The first thing you might try is to add the whole predicted mean error to the SGP4 position. We let the variance decide how much of that adjustment to take, component by component. The candidate $\mathbf d$ and the corrected position $\mathbf m$ are

$$
\begin{aligned}
d_j&=\frac{\mu_j^2}{\mu_j^2+P_{jj}}\,\mu_j,\\
\mathbf m(t)&=\mathbf r_{\rm SGP4}(t)+U_{\rm pred}(t)\,\mathbf d(t).
\end{aligned}
$$

Squaring both distances gives a fairly simple condition for when the candidate helps.

$$
\|\mathbf e-\mathbf d\|^2<\|\mathbf e\|^2
\quad\Longleftrightarrow\quad
\mathbf e^\top\mathbf d>\tfrac12\,\mathbf d^\top\mathbf d.
$$

If $\mathbf e\sim\mathcal N(\boldsymbol\mu,P)$, then $\mathbf e^\top\mathbf d$ is Gaussian with mean $\boldsymbol\mu^\top\mathbf d$ and variance $\mathbf d^\top P\mathbf d$. Its upper tail above the threshold gives

$$
p_{\rm help}=\Phi\!\left(
\frac{\boldsymbol\mu^\top\mathbf d-\tfrac12\|\mathbf d\|^2}
{\sqrt{\mathbf d^\top P\mathbf d}}\right),
$$

where $\Phi$ is the standard normal CDF. This is the whole candidate calculation for one forecast epoch.

```python
d = mu * mu**2 / (mu**2 + np.diag(P))
variance = d @ P @ d
margin = mu @ d - 0.5 * (d @ d)
p_help = norm.cdf(margin / np.sqrt(variance)) if variance > 0 else 0.5
```

The final decision is made per satellite at the cutoff. The window must have passed the rolling checks, and $p_{\rm help}$ must be at least $0.99$ at every sampled epoch of the forecast, including its origin. Both satellites passed in this run. We froze the apply-or-withhold decision for the whole interval while letting $\mathbf d(h)$ vary with time. The 99% is a probability under the fitted model.

For a sense of the scales, at the shared crossing Swarm A's estimated mean error in RTN was $(47.73,-174.56,257.93)\,\mathrm m$, with standard deviations $(7.12,21.97,8.72)\,\mathrm m$. The candidate was $(46.69,-171.84,257.63)\,\mathrm m$. The along-track variance pulls that component back by nearly three metres, while the normal correction takes almost the whole estimated error.

### What happened on the held-out arc?

For each satellite we scored $E_{\rm raw}(t)=\|\mathbf r_{\rm ref}(t)-\mathbf r_{\rm SGP4}(t)\|$ and $E_{\rm corr}(t)=\|\mathbf r_{\rm ref}(t)-\mathbf m(t)\|$. The RMSE is the square root of the mean of the 360 squared distances. All 360 positions improved for each satellite.

| Satellite | Test RMSE, raw → corrected | Error at crossing, raw → corrected |
| --- | --- | --- |
| Swarm A | 310.21 → 6.26 m | 312.02 → 3.42 m |
| Swarm C | 336.31 → 3.49 m | 336.64 → 2.07 m |

![Separate log-scale error plots for Swarm A and C, with the corrected positions closer to the reference throughout the six-minute test.](/writings/assets/satellite-collision/position-errors.png "The corrected errors grow as we extrapolate away from the cutoff. They stay below the raw SGP4 errors over this test window.")

![Two three-dimensional plots comparing the original SGP4, corrected, and reference paths around the crossing in the same Earth-centered coordinates.](/writings/assets/satellite-collision/trajectory-closeup.png "We subtract the same fixed Swarm A reference position from all six curves. The dots mark the shared crossing timestamp.")

## From a miss distance to a probability

### What uncertainty goes around the predicted path?

Suppose the forecast error is $\mathbf e=\boldsymbol\mu+\boldsymbol\xi$, with $\mathbb E[\boldsymbol\xi]=0$ and $\operatorname{Cov}(\boldsymbol\xi)=P$. After a deterministic correction $\mathbf d$, the centered covariance is still $P$. The second moment about the corrected prediction is

$$
S_{\rm RTN}
=\mathbb E[(\mathbf e-\mathbf d)(\mathbf e-\mathbf d)^\top]
=P+(\boldsymbol\mu-\mathbf d)(\boldsymbol\mu-\mathbf d)^\top.
$$

We used $S_{\rm RTN}$ as the covariance of a zero-mean Gaussian error around the chosen path. So if a forecast leaves a bias in one direction, we account for it by spreading the distribution in that direction. This matches the second moment about the chosen path. It approximates the biased distribution by centering it there, which is a consequential choice when the mean path is far from the reference.

For the frozen SGP4 baseline, we set $\mathbf d=0$ and fix the RTN error budget at $h=0$. The predicted RTN axes still rotate at the time of closest approach. For projected SGP4, we also set $\mathbf d=0$ and evaluate the budget at that approach time. For the gated forecast, we move the path by the applied $\mathbf d(t)$ and project the budget including the remaining bias $\boldsymbol\mu-\mathbf d$. Each satellite's budget goes into GCRS as $S_i=U_{{\rm pred},i}S_{{\rm RTN},i}U_{{\rm pred},i}^\top$.

### Closest approach and the encounter plane

Let $\mathbf r_{\rm rel}(t)=\mathbf m_A(t)-\mathbf m_C(t)$. We spline the forecast positions and minimize the squared separation near the selected crossing,

$$
t_c=\underset{t\in[-60,60]\,\mathrm s}{\arg\min}\,
\|\mathbf r_{\rm rel}(t)\|^2.
$$

We used the one-second grid to bracket local minima, then refined them on the continuous curves. Each forecast gets its own $t_c$. At an interior minimum $\mathbf r_{\rm rel}^\top\mathbf v_{\rm rel}=0$, with $\mathbf v_{\rm rel}=\dot{\mathbf r}_{\rm rel}$ from the spline derivatives. Over a sufficiently short encounter, approximate the relative motion as a straight line with fixed uncertainty. A collision is then equivalent to this line passing within the combined hard-body radius of the origin. The distance from the line to the origin lives in the plane perpendicular to $\mathbf v_{\rm rel}$. [NASA conjunction assessment handbook](https://www.nasa.gov/wp-content/uploads/2024/01/oce-51-nasa-spacecraft-conjunction-assessment.pdf).

To construct that plane, choose a Cartesian unit vector $\mathbf a$ least aligned with $\hat{\mathbf q}_3=\mathbf v_{\rm rel}/\|\mathbf v_{\rm rel}\|$. Then

$$
\begin{aligned}
\hat{\mathbf q}_1&=\frac{\hat{\mathbf q}_3\times\mathbf a}
{\|\hat{\mathbf q}_3\times\mathbf a\|},\\
\hat{\mathbf q}_2&=\hat{\mathbf q}_3\times\hat{\mathbf q}_1,\qquad
Q=[\,\hat{\mathbf q}_1\ \hat{\mathbf q}_2\,].
\end{aligned}
$$

Assuming independent satellite errors, the relative covariance is $S_{\rm rel}=S_A+S_C$. With cross-covariance $K_{AC}$, the sum would also have the terms $-K_{AC}-K_{AC}^\top$. At $t_c$ we project the mean and covariance as

$$
\mathbf b=Q^\top\mathbf r_{\rm rel}(t_c),\qquad
C=Q^\top S_{\rm rel}(t_c)\,Q.
$$

We use illustrative spherical radii $R_A=R_C=5\,\mathrm m$. The collision event for the 2D Gaussian $Z\sim\mathcal N(\mathbf b,C)$ is $\|Z\|\le R$, with $R=R_A+R_C$. In polar coordinates, with $\mathbf z=(\rho\cos\theta,\rho\sin\theta)^\top$, the probability is

$$
\begin{aligned}
p(\mathbf z)&=\frac{\exp[-\tfrac12(\mathbf z-\mathbf b)^\top
C^{-1}(\mathbf z-\mathbf b)]}{2\pi\sqrt{\det C}},\\
P_c(\mathbf b,C)&=\int_0^{2\pi}\int_0^R
p(\mathbf z)\,\rho\,d\rho\,d\theta.
\end{aligned}
$$

The extra $\rho$ in the integrand is the polar Jacobian. In the code it multiplies the radial weights. With the Gauss–Legendre nodes and weights already mapped to $[0,R]$ and $[0,2\pi]$, one pass of the integration looks like this.

```python
unit = np.column_stack((np.cos(theta), np.sin(theta)))
points = rho[:, None, None] * unit
residual = (points - b).reshape(-1, 2).T
L = np.linalg.cholesky(C)
u = np.linalg.solve(L, residual)
log_pdf = -0.5 * (u**2).sum(axis=0)
log_pdf -= np.log(2 * np.pi) + np.log(L.diagonal()).sum()
disk_weights = np.outer(w_rho * rho, w_theta)
log_pc = logsumexp(log_pdf + np.log(disk_weights.ravel()))
```

The Cholesky solve handles the covariance in the Gaussian exponent, and the log sum keeps even very small probabilities representable as logarithms. We double both quadrature orders until the integral stabilizes. All three main calculations converged at orders 32 radial and 64 angular.

We also checked the local straight-line approximation. With along-velocity spread $\sigma_\parallel=\sqrt{\hat{\mathbf q}_3^\top S_{\rm rel}\hat{\mathbf q}_3}$, we used the interval $t_c\pm T$ around the minimum, where

$$
T=\frac{3\sigma_\parallel+R}{\|\mathbf v_{\rm rel}\|}.
$$

At offsets $\pm T$ and $\pm T/2$, we compared the projected departure from straight-line motion to $0.1\max(R,\sqrt{\lambda_{\min}(C)})$. We also required the velocity unit vector to change by less than $0.05$ in norm and the 3D relative covariance by less than 10% in relative Frobenius norm. All three forecasts passed these local checks.

### How much of the result came from the uncertainty assumption?

| Forecast | Closest separation | TCA after cutoff | Quadrature $P_c$ | Monte Carlo $P_c$ | Log loss |
| --- | --- | --- | --- | --- | --- |
| SGP4, frozen | 107.794 m | 181.735 s | 1.1010% | 1.1135% | 4.5089 |
| SGP4, projected | 107.794 m | 181.735 s | 0.4832% | 0.4791% | 5.3326 |
| Gated, projected | 4.629 m | 179.992 s | 21.7413% | 21.7621% | 1.5260 |

Each Monte Carlo check counted how many of one million draws from the corresponding $Z$ landed inside the disk. The agreement tells us the quadrature and sampling implement the same model. To score that model against the reference, we use the binary outcome $y=\mathbf 1[\min_t\|\mathbf r_{A,\rm ref}(t)-\mathbf r_{C,\rm ref}(t)\|\le R]$ over the same window. The reference minimum is $0.286440\,\mathrm m$, giving $y=1$ under our assumed radii. The two scores we use are

$$
\begin{aligned}
\mathrm{Brier}&=(P_c-y)^2,\\
\mathrm{log\ loss}&=-y\log P_c-(1-y)\log(1-P_c).
\end{aligned}
$$

The gate gave the best score on this particular positive example. The reference supplies one outcome, which is nowhere near enough to tell us whether a forecast of about 22% is calibrated.

![A log-scale separation plot near the crossing and a bar chart of the three collision-probability forecasts.](/writings/assets/satellite-collision/encounter-probability.png "The two raw SGP4 forecasts share the same mean trajectory. Their probabilities differ because their error budgets differ.")

The check I found most revealing was to repeat the integral using just the centered $P$ for every trajectory. Both SGP4 probabilities became tiny. The frozen one went to $4.80\times10^{-59}$ and the projected one to $4.92\times10^{-14}$, as probabilities on a zero-to-one scale. The gated forecast moved from $21.7413\%$ to $22.0276\%$. The remaining bias was doing a lot of work in the two raw error budgets. I can check the improvement in the positions directly, but judging those probability estimates takes separate data about the errors.

## What if the covariance is too big?

Hold $\mathbf b$ fixed and multiply the nominal encounter-plane covariance $C_0$ by $k>0$. If the disk is small compared with the scale over which the density varies, its probability is approximately its area times the density at its center. In two dimensions, $\sqrt{\det(kC_0)}=k\sqrt{\det C_0}$, so

$$
\begin{aligned}
\nu_0^2&=\mathbf b^\top C_0^{-1}\mathbf b,\\
P_c(k)&\simeq\frac{R^2}{2k\sqrt{\det C_0}}\,
\exp\!\left(-\frac{\nu_0^2}{2k}\right),\\
\frac{d}{dk}\log P_c(k)&\simeq-\frac1k+\frac{\nu_0^2}{2k^2}.
\end{aligned}
$$

The small-disk curve has its peak at $k^*_{\rm approx}=\nu_0^2/2$ for $\nu_0^2>0$. For a mean outside the disk, a very narrow Gaussian puts little mass inside it. Broadening it can help mass reach the disk, and at large $k$ the density gets diluted across a much larger area. If the mean is strictly inside the disk, the exact probability tends to one as $k\to0^+$. That's what happens in the corrected case, where the disk-center approximation gives a misleading peak.

We integrated the full disk on a log-spaced sweep over $[10^{-2},10^2]$ and searched for the peak in log scale. The frozen and projected SGP4 peaks were near $k=0.1009$ and $0.3603$, respectively. The largest corrected value in that search was at the lower end, near $k=0.01$. All three curves stayed above the illustrative $10^{-4}$ threshold over $k\in[0.5,2]$. That interval was a sensitivity scenario we chose for the exercise. [Alfano's analysis of maximum conjunction probability](https://celestrak.org/socrates/AIAA-03-548.pdf).

![Log-log covariance sweep showing two SGP4 peaks and a corrected forecast whose probability falls as covariance increases.](/writings/assets/satellite-collision/covariance-sweep.png "The vertical dotted lines are the small-disk peak estimates. Shading marks the illustrative covariance range and the horizontal dashed line marks the decision threshold.")

## How much of a burn would the model ask for?

We tried an impulsive change in Swarm A's velocity at a candidate time $t_b$ and asked how it would move the relative position at the original corrected $t_c$. The state transition matrix block $\Phi_{rv}$ is the derivative of the propagated position with respect to the initial velocity, holding the initial position fixed. For each column $i$, we propagated twice from the corrected state at $t_b$, adding and subtracting $\delta\,\mathbf e_i$ in velocity, with $\delta=10^{-4}\,\mathrm{m/s}$.

$$
(\Phi_{rv})_{:i}\simeq
\frac{\mathbf r(t_c;\,\mathbf v_b+\delta\,\mathbf e_i)
-\mathbf r(t_c;\,\mathbf v_b-\delta\,\mathbf e_i)}{2\delta}.
$$

We used two-body gravity with Earth's $J_2$ term. For $\mathbf r=(x,y,z)^\top$, $r=\|\mathbf r\|$, Earth radius $R_E$, and gravitational parameter $\mu_E$, the acceleration in that propagation is

$$
\begin{aligned}
q&=z^2/r^2,\\
\ddot{\mathbf r}&=-\frac{\mu_E}{r^3}\mathbf r
+\frac{3J_2\mu_E R_E^2}{2r^5}
\begin{bmatrix}
x(5q-1)\\
y(5q-1)\\
z(5q-3)
\end{bmatrix}.
\end{aligned}
$$

To first order $\delta\mathbf r(t_c)=\Phi_{rv}\Delta\mathbf v$. Define $G(t_b)=Q^\top\Phi_{rv}$, so the displaced mean in the original plane is $\mathbf b+G(t_b)\Delta\mathbf v$. With $Q$, $C$ and $t_c$ fixed, we solved the following problem for each sampled burn time.

$$
\begin{aligned}
\min_{\Delta\mathbf v}\quad & \|\Delta\mathbf v\|_2^2\\
\text{subject to}\quad &P_c(\mathbf b+G(t_b)\Delta\mathbf v,C)\le10^{-4},\\
&|\Delta v_i|\le0.5\,\mathrm{m/s}\quad (i=1,2,3).
\end{aligned}
$$

We sampled nine burn times from the forecast cutoff to 30 seconds before $t_c$. At each one, we ran SLSQP from zero and from guesses based on the small-disk probability ellipse. The ellipse gives us starting points. Each solve checks the constraint using the full disk integral.

```text
for each sampled burn time:
    G = project the finite-difference position derivatives into the plane
    for each starting guess:
        minimize squared impulse with the velocity component bounds
        require log_collision_probability(b + G @ impulse, C) <= log(epsilon)
        keep successful solutions within the risk tolerance
take the retained impulse with the smallest norm
```

The smallest feasible impulse it found was $0.161168\,\mathrm{m/s}$, at the forecast cutoff, about $179.992\,\mathrm s$ before the corrected approach. Its predicted $P_c$ was about $10^{-4}$ in the fixed-plane model.

![The smallest feasible impulse found grows as the time remaining before closest approach shrinks.](/writings/assets/satellite-collision/maneuver-lead-time.png "The plot shows the sampled times where the optimizer found a feasible candidate. At the two latest burn times it found none within the component bounds.")

There are two things I'd want to check before reading more into that number. The optimization only gives the best result it found among sampled times and local solves. And the evaluation would have to propagate the finite burn, find the new closest approach, and recalculate the plane and uncertainty there. Here we were asking a much smaller question about the size of a change suggested by the linearized model.

## What I take from this

The past SGP4 errors were useful over the six minutes we tested. I feel comfortable saying that much because we can go back and measure the positions. The 720 held-out positions are correlated points on the same two short arcs, and the reference collision label comes from a single constructed encounter with illustrative radii. I'd like to see what happens to the gate and the probability estimates on independent encounters, especially ones in which the reference paths miss. The same model should have to explain those, too.

Gayatri prepared and aligned the reference data, documented the split, and developed the RTN model. Madhav developed the covariance sweep and maneuver model. The six figures here are from our final project notebook. The prepared data and implementation are available in the [project repository at the commit used for the reported run](https://github.com/abhinavr11/satellite-collision-avoidance/tree/e14ad83beab73898361b7ffe5c403c4c2da36ce4).
